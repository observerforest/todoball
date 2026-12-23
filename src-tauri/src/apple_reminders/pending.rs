//! A pending phone receipt authorizes another observation only. A normal
//! pass may have committed other items, so require proof of the entire batch.
use super::model::{Config, MirrorItem};
use super::read_only;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

pub(super) fn validate(items: &[MirrorItem], result: &Value, prior: &Config, read_only: bool) -> Result<(), String> {
    let pending = result["pendingIds"].as_array().ok_or("native_error")?;
    if pending.is_empty() { return Err("native_error".into()); }
    let mut remaining: BTreeMap<_, _> = items.iter().map(|item| (item.id.as_str(), item)).collect();
    for error in result["errors"].as_array().ok_or("native_error")? {
        let id = error["id"].as_str().ok_or("native_error")?;
        if error["code"] != "duplicate_reminder" || remaining.remove(id).is_none() {
            return Err("native_error".into());
        }
    }
    for applied in result["applied"].as_array().ok_or("native_error")? {
        let id = applied["id"].as_str().ok_or("native_error")?;
        let item = remaining.remove(id).ok_or("native_error")?;
        if applied["signature"] != item.signature()? { return Err("native_error".into()); }
    }
    let mut managed = BTreeSet::new();
    for entry in result["managedReminders"].as_array().ok_or("native_error")? {
        let id = entry["id"].as_str().ok_or("native_error")?;
        managed.insert(id);
        // A previously proven occurrence may still be managed after deletion
        // or on an old installation without an Apple item identifier.
        if !read_only && result["appleItemIds"][id].is_null() && !same_handoff(prior, id, entry["at"].as_i64()) {
            return Err("native_error".into());
        }
    }
    for entry in pending {
        let id = entry.as_str().ok_or("native_error")?;
        let item = remaining.remove(id).ok_or("native_error")?;
        if !item.apple_reminder || !item.active() || managed.contains(id) || prior.managed_ids.contains(id) {
            return Err("native_error".into());
        }
        if let Some(signature) = prior.applied.get(id) {
            let old: MirrorItem = serde_json::from_str(signature).map_err(|_| "invalid_sync_settings")?;
            if signature == &item.signature()? || old.remind_at.zip(item.remind_at).is_some_and(|(a, b)| a != b) {
                return Err("native_error".into());
            }
        }
    }
    // Read-only passes can observe a match without applying a change.
    if !read_only && !remaining.is_empty() { return Err("native_error".into()); }
    Ok(())
}

fn same_handoff(prior: &Config, id: &str, at: Option<i64>) -> bool {
    prior.managed_ids.contains(id) && prior.applied.get(id)
        .and_then(|raw| serde_json::from_str::<MirrorItem>(raw).ok())
        .is_some_and(|old| old.active() && old.remind_at == at)
}

fn selected_source(status: &Value) -> Option<&str> {
    let id = status["calendarId"].as_str()?;
    let mut matches = status["calendars"].as_array()?.iter().filter(|calendar| calendar["id"] == id);
    let source = matches.next()?["sourceId"].as_str()?;
    (!source.is_empty() && matches.next().is_none()).then_some(source)
}

pub(super) fn same_list(initial: &Value, current: &Value) -> bool {
    initial["calendarId"] == current["calendarId"]
        && selected_source(initial).is_some_and(|source| Some(source) == selected_source(current))
}

pub(super) struct Library<'a> {
    path: &'a Path,
    device: u64,
    inode: u64,
}

impl<'a> Library<'a> {
    pub(super) fn capture(path: &'a Path) -> Result<Self, String> {
        let metadata = fs::metadata(path).map_err(|_| "tasks_unavailable")?;
        Ok(Self { path, device: metadata.dev(), inode: metadata.ino() })
    }

    pub(super) fn verify(&self, current: &Path, original: &str) -> Result<(), String> {
        let canonical = fs::canonicalize(current).map_err(|_| "tasks_unavailable")?;
        let metadata = fs::metadata(&canonical).map_err(|_| "tasks_unavailable")?;
        if self.path != canonical || self.device != metadata.dev() || self.inode != metadata.ino()
            || read_only::snapshot(&canonical)? != original {
            return Err("data_conflict".into());
        }
        Ok(())
    }
}
