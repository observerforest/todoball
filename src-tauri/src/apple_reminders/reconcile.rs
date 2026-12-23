//! Apply a native response to a working copy. Failed or pending entries
//! must never erase the last known handoff time of another occurrence.
use super::model::{Config, MirrorItem, Occurrence};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

pub(super) struct Observation {
    pub managed: Vec<Occurrence>,
    pub moved: Vec<Occurrence>,
}

// A duplicated marker skips only that task. An inconsistent response cannot
// authorize an observation or update a binding, even for a different task.
pub(super) fn validate_failures(items: &[MirrorItem], result: &Value, errors: &[Value]) -> Result<(), String> {
    if errors.is_empty() { return Ok(()); }
    let mut failed = BTreeSet::new();
    for error in errors {
        let id = error["id"].as_str().ok_or("native_error")?;
        if !failed.insert(id) { return Err("native_error".into()); }
    }
    if items.iter().filter(|item| failed.contains(item.id.as_str())).count() != failed.len() {
        return Err("native_error".into());
    }
    for key in ["applied", "managedReminders", "pendingIds"] {
        for entry in result[key].as_array().ok_or("native_error")? {
            let id = if key == "pendingIds" { entry } else { &entry["id"] };
            if failed.contains(id.as_str().ok_or("native_error")?) { return Err("native_error".into()); }
        }
    }
    Ok(())
}

pub(super) fn observe(items: &[MirrorItem], result: &Value, config: &Config) -> Result<Observation, String> {
    let managed: Vec<Occurrence> = serde_json::from_value(result["managedReminders"].clone()).map_err(|_| "native_error")?;
    let moved: Vec<Occurrence> = serde_json::from_value(result["movedReminders"].clone()).map_err(|_| "native_error")?;
    let current: BTreeMap<_,_> = items.iter().filter(|item| item.active())
        .map(|item| (&item.id, item.remind_at)).collect();
    let mut handed_off = BTreeSet::new();
    for occurrence in &managed {
        if !handed_off.insert(&occurrence.id) || current.get(&occurrence.id) != Some(&Some(occurrence.at)) {
            return Err("native_error".into());
        }
    }
    let mut identifiers = BTreeSet::new();
    for (id, value) in result["appleItemIds"].as_object().ok_or("native_error")? {
        let identifier = value.as_str().ok_or("native_error")?;
        if identifier.is_empty() || identifier.len() > 2048 || identifier.chars().any(char::is_control)
            || !handed_off.contains(id) || !identifiers.insert(identifier) {
            return Err("native_error".into());
        }
        if config.apple_item_ids.get(id).is_some_and(|known| known != identifier)
            && config.applied.get(id).and_then(|raw| serde_json::from_str::<MirrorItem>(raw).ok())
                .is_some_and(|old| old.active() && current.get(id) == Some(&old.remind_at)) {
            return Err("native_error".into());
        }
    }
    let mut verified = BTreeSet::new();
    for occurrence in &moved {
        if !handed_off.contains(&occurrence.id) || !verified.insert(&occurrence.id)
            || current.get(&occurrence.id) != Some(&Some(occurrence.at))
            || !config.managed_ids.contains(&occurrence.id) || !config.apple_item_ids.contains_key(&occurrence.id)
            || !config.applied.get(&occurrence.id)
                .and_then(|raw| serde_json::from_str::<MirrorItem>(raw).ok())
                .is_some_and(|item| item.active() && item.remind_at == Some(occurrence.at)) {
            return Err("native_error".into());
        }
    }
    Ok(Observation { managed, moved })
}

pub(super) fn reconcile(items: &[MirrorItem], result: &Value, observation: &Observation, config: &Config) -> Result<Config, String> {
    let mut next = config.clone();
    let current: BTreeMap<_,_> = items.iter().map(|item| (item.id.as_str(), item)).collect();
    let managed: BTreeSet<_> = observation.managed.iter().map(|occurrence| occurrence.id.as_str()).collect();
    let ids = result["appleItemIds"].as_object().ok_or("native_error")?;
    let mut applied = BTreeSet::new();
    for entry in result["applied"].as_array().ok_or("native_error")? {
        let id = entry["id"].as_str().ok_or("native_error")?;
        let item = current.get(id).ok_or("native_error")?;
        let signature = item.signature()?;
        if !applied.insert(id) || entry["signature"] != signature { return Err("native_error".into()); }
        let previous = next.applied.insert(id.to_owned(), signature)
            .and_then(|raw| serde_json::from_str::<MirrorItem>(&raw).ok());
        if managed.contains(id) {
            next.managed_ids.insert(id.to_owned());
            if let Some(identifier) = ids.get(id) {
                next.apple_item_ids.insert(id.to_owned(), identifier.as_str().ok_or("native_error")?.to_owned());
            } else if !previous.is_some_and(|old| old.active() && old.remind_at == item.remind_at) {
                next.apple_item_ids.remove(id);
            }
        } else {
            next.managed_ids.remove(id);
            next.apple_item_ids.remove(id);
        }
    }
    if !managed.is_subset(&applied) { return Err("native_error".into()); }
    next.moved_reminders.retain(|old| !applied.contains(old.id.as_str()));
    next.moved_reminders.extend(observation.moved.iter().cloned());
    next.validate()?;
    Ok(next)
}
