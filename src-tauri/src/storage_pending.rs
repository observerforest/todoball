//! Only complete, unmodified new items are eligible for the offline queue.
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use serde_json::Value;
use super::{check, files, task_lock, OFFLINE, UNAVAILABLE};

pub(crate) const PENDING: &str = ".todoball/pending-captures";
pub(crate) const LIMIT: u64 = 1024 * 1024;
const INVALID: &str = "pending_invalid";

fn timestamp(value: &Value) -> bool {
    value.as_i64().is_some_and(|n| n.unsigned_abs() <= 8_640_000_000_000_000)
}

fn schedule(value: &Value) -> bool {
    value.is_null() || value.as_object().is_some_and(|fields| fields.len() == 3)
        && timestamp(&value["start"]) && timestamp(&value["end"])
        && value["start"].as_i64() < value["end"].as_i64()
        && matches!(value["color"].as_str(), Some("sage" | "blue" | "amber" | "rose" | "violet"))
}

pub(crate) fn name(item: &Value) -> Result<String, String> {
    let id = item["id"].as_str().ok_or(INVALID)?;
    if !(1..=100).contains(&id.len())
        || !id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        || !item.as_object().is_some_and(|fields| fields.len() == 10)
        || !item["text"].as_str().is_some_and(|text| !text.trim().is_empty())
        || !item["tag"].is_string() || item["status"] != "todo"
        || item["deleted"] != false || item["notified"] != false
        || !timestamp(&item["createdAt"]) || item["updatedAt"] != item["createdAt"]
        || !item.get("remindAt").is_some_and(|v| v.is_null() || timestamp(v))
        || !item.get("schedule").is_some_and(schedule) {
        return Err(INVALID.into());
    }
    Ok(format!("{id}.json"))
}

pub(crate) fn root(home: &Path, create: bool) -> Result<Option<PathBuf>, String> {
    let path = home.join(PENDING);
    let metadata = if create { files::ensure(home, &path)? } else {
        let Some(meta) = files::directory(home, &path)? else { return Ok(None); };
        meta
    };
    if metadata.mode() & 0o077 != 0 { return Err(UNAVAILABLE.into()); }
    Ok(Some(path))
}

pub(crate) fn read(path: &Path) -> Result<Option<Value>, String> {
    let Some(bytes) = files::read(path, LIMIT, true)? else { return Ok(None); };
    let item = serde_json::from_slice(&bytes).map_err(|_| INVALID)?;
    if path.file_name().and_then(|s| s.to_str()) != Some(&name(&item)?) { return Err(INVALID.into()); }
    Ok(Some(item))
}

pub(crate) fn save_pending(home: &Path, directory: &Path, item: &Value) -> Result<(), String> {
    let filename = name(item)?;
    let bytes = serde_json::to_vec(item).map_err(|_| INVALID)?;
    if bytes.len() as u64 > LIMIT { return Err(INVALID.into()); }
    let _lock = task_lock(home)?;
    if !matches!(check(home, directory), Err(reason) if reason == OFFLINE) {
        return Err(UNAVAILABLE.into());
    }
    let path = root(home, true)?.ok_or(UNAVAILABLE)?.join(filename);
    match read(&path)? {
        Some(previous) if previous == *item => Ok(()),
        Some(_) => Err("pending_conflict".into()),
        None => files::publish(home, &path, &bytes),
    }
}

pub(super) fn read_pending(home: &Path) -> Result<Vec<Value>, String> {
    let Some(path) = root(home, false)? else { return Ok(Vec::new()); };
    let mut items = Vec::new();
    for (index, entry) in fs::read_dir(path).map_err(|_| UNAVAILABLE)?.enumerate() {
        if index >= 256 { return Err(INVALID.into()); }
        let entry = entry.map_err(|_| UNAVAILABLE)?;
        if entry.path().extension().is_some_and(|suffix| suffix == "json") {
            if let Some(item) = read(&entry.path())? { items.push(item); }
            if items.len() == 32 { break; }
        }
    }
    items.sort_by_key(|item| item["createdAt"].as_i64());
    Ok(items)
}
