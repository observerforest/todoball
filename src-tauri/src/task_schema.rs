//! Validate the version before projecting a task and keep extensions opaque during a desktop write.
use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

type Fields = BTreeMap<String, Box<RawValue>>;
type Raw = Box<RawValue>;

#[derive(Deserialize)]
struct Header<'a> {
    #[serde(borrow)]
    version: Option<&'a RawValue>,
}

/// Parse only the version, even if a future release has renamed or retyped the entire list.
pub(crate) fn check_version(text: &str) -> Result<(), String> {
    let header: Header = serde_json::from_str(text).map_err(|_| "invalid_tasks")?;
    if header.version.and_then(|raw| raw.get().parse::<f64>().ok()).is_some_and(|v| v > 1.0) {
        return Err("task_schema_newer".into());
    }
    Ok(())
}

fn raw(value: &impl Serialize) -> Result<Raw, String> {
    serde_json::value::to_raw_value(value).map_err(|err| err.to_string())
}

const TASK_FIELDS: &[&str] = &["id", "text", "tag", "status", "createdAt", "updatedAt", "remindAt",
    "notified", "deleted", "schedule", "appleReminder", "phoneReminderAt"];

/// Copy each unrecognized value byte-for-byte, including numbers beyond Rust or JS number ranges.
fn keep_extensions(old: Fields, new: &mut Fields, known: &[&str]) -> bool {
    let mut changed = false;
    for (key, value) in old {
        if !known.contains(&key.as_str()) && new.get(&key).is_none_or(|v| v.get() != value.get()) {
            new.insert(key, value);
            changed = true;
        }
    }
    changed
}

fn fields(value: &RawValue) -> Option<Fields> { serde_json::from_str(value.get()).ok() }

fn id(task: &Fields) -> Option<String> {
    let value = task.get("id")?.get();
    serde_json::from_str::<String>(value).ok().or_else(|| value.parse::<f64>().ok().map(|_| value.to_owned()))
}

fn updated_at(task: &Fields) -> f64 {
    let timestamp = task.get("updatedAt").filter(|v| v.get() != "null").or_else(|| task.get("at"));
    let Some(raw) = timestamp else { return 0.0; };
    let raw = raw.get();
    match raw {
        "null" | "false" => 0.0,
        "true" => 1.0,
        _ if raw.starts_with('"') => {
            let value: String = serde_json::from_str(raw).unwrap_or_default();
            if value.trim().is_empty() { 0.0 } else { value.trim().parse().unwrap_or(f64::NAN) }
        }
        _ => raw.parse().unwrap_or(f64::NAN),
    }
}

fn projected_task(task: &Fields) -> bool {
    task.get("text").is_some_and(|value| value.get().starts_with('"'))
}

fn keep_task(old: Fields, task: &mut Fields) -> Result<bool, String> {
    let mut changed = false;
    if let Some(schedule) = old.get("schedule").and_then(|v| fields(v)) {
        let mut next = task.get("schedule").and_then(|v| fields(v)).unwrap_or_default();
        if keep_extensions(schedule, &mut next, &["start", "end", "color"]) {
            task.insert("schedule".into(), raw(&next)?);
            changed = true;
        }
    }
    Ok(keep_extensions(old, task, TASK_FIELDS) || changed)
}

pub(crate) fn prepare_save<'a>(current: Option<&str>, candidate: &'a str) -> Result<Cow<'a, str>, String> {
    if let Some(current) = current { check_version(current)?; }
    check_version(candidate)?;
    let Some(current) = current else { return Ok(Cow::Borrowed(candidate)); };
    let parse = |text: &str| serde_json::from_str::<Fields>(text).map_err(|_| "invalid_tasks".to_owned());
    let mut old = parse(current)?;
    let mut new = parse(candidate)?;
    let previous: Vec<Raw> = old.remove("items").and_then(|v| serde_json::from_str(v.get()).ok()).unwrap_or_default();
    let mut original: HashMap<String, Fields> = HashMap::new();
    let mut opaque = Vec::new();
    for value in previous {
        if let Some(task) = fields(&value).filter(projected_task) {
            if let Some(key) = id(&task) {
                if original.get(&key).is_none_or(|other| updated_at(&task) > updated_at(other)) {
                    original.insert(key, task);
                }
                continue;
            }
        }
        opaque.push(value);
    }
    let mut changed = keep_extensions(old, &mut new, &["version", "items"]);
    if let Some(items) = new.get("items") {
        let mut items: Vec<Raw> = serde_json::from_str(items.get()).map_err(|_| "invalid_tasks")?;
        let mut items_changed = false;
        for item in &mut items {
            if let Some(mut task) = fields(item) {
                if let Some(previous) = id(&task).and_then(|key| original.remove(&key)) {
                    if keep_task(previous, &mut task)? {
                        *item = raw(&task)?;
                        items_changed = true;
                    }
                }
            }
        }
        if !opaque.is_empty() {
            let mut counts = HashMap::new();
            for item in &items { *counts.entry(item.get().to_owned()).or_insert(0usize) += 1; }
            for item in opaque {
                if let Some(count) = counts.get_mut(item.get()).filter(|c| **c > 0) {
                    *count -= 1;
                } else {
                    items.push(item);
                    items_changed = true;
                }
            }
        }
        if items_changed {
            new.insert("items".into(), raw(&items)?);
            changed = true;
        }
    }
    if changed { serde_json::to_string(&new).map(Cow::Owned).map_err(|error| error.to_string()) }
    else { Ok(Cow::Borrowed(candidate)) }
}
