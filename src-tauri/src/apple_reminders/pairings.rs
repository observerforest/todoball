//! A delayed phone reminder may first be seen during a read-only check.
//! Keep that binding in this application instance only. It is valid for one
//! active task, timestamp, task library and selected calendar.
use super::model::{Config, MirrorItem};
use super::reconcile::Observation;
use serde_json::Value;
use std::collections::BTreeMap;

#[derive(Clone)]
struct Binding {
    at: i64,
    identifier: String,
    signature: String,
}

#[derive(Clone, Default)]
pub(super) struct Pairings {
    library: String,
    calendar: Option<String>,
    bindings: BTreeMap<String, Binding>,
}

impl Pairings {
    pub(super) fn prepare(&mut self, config: &Config, items: &[MirrorItem]) -> Result<Config, String> {
        if self.library != config.store_identity || self.calendar != config.calendar_id {
            self.library.clone_from(&config.store_identity);
            self.calendar.clone_from(&config.calendar_id);
            self.bindings.clear();
        }
        let mut prior = config.clone();
        let mut valid = BTreeMap::new();
        for item in items.iter().filter(|item| item.active() && item.apple_reminder) {
            let Some(binding) = self.bindings.remove(&item.id) else { continue; };
            if Some(binding.at) != item.remind_at { continue; }
            if config.apple_item_ids.contains_key(&item.id)
                && config.applied.get(&item.id).and_then(|old| serde_json::from_str::<MirrorItem>(old).ok())
                    .is_some_and(|old| old.active() && old.remind_at == item.remind_at) {
                continue;
            }
            prior.applied.insert(item.id.clone(), binding.signature.clone());
            prior.apple_item_ids.insert(item.id.clone(), binding.identifier.clone());
            prior.managed_ids.insert(item.id.clone());
            prior.moved_reminders.retain(|moved| moved.id != item.id);
            valid.insert(item.id.clone(), binding);
        }
        self.bindings = valid;
        prior.validate()?;
        Ok(prior)
    }

    pub(super) fn remember(&mut self, items: &[MirrorItem], observed: &Observation, result: &Value) -> Result<(), String> {
        let current: BTreeMap<_,_> = items.iter().map(|item| (&item.id, item)).collect();
        for occurrence in &observed.managed {
            let Some(item) = current.get(&occurrence.id).filter(|item| item.apple_reminder) else { continue; };
            let Some(identifier) = result["appleItemIds"][&occurrence.id].as_str() else { continue; };
            self.bindings.entry(occurrence.id.clone()).or_insert(Binding {
                at: occurrence.at,
                identifier: identifier.to_owned(),
                signature: item.signature()?,
            });
        }
        Ok(())
    }
}
