//! Data accepted by the one-way Apple Reminders mirror. UI-only fields never
//! enter its signature, so marking a desktop notification delivered cannot
//! rearm an already-synchronized phone notification.

use serde::{Deserialize, Deserializer, Serialize};
use std::collections::{BTreeMap, BTreeSet};

/// Accept legacy JSON timestamps ending in `.0`, without accepting fractional
/// milliseconds, strings, or numbers outside i64. Domain range checks stay in validate.
fn deserialize_reminder_timestamp<'de, D: Deserializer<'de>>(deserializer: D) -> Result<Option<i64>, D::Error> {
    let Some(number) = Option::<serde_json::Number>::deserialize(deserializer)? else { return Ok(None); };
    if let Some(integer) = number.as_i64() { return Ok(Some(integer)); }
    if let Some(value) = number.as_f64() {
        // i64::MAX rounds up in f64, so the upper bound must be exclusive.
        if value.is_finite() && value.fract() == 0.0
            && value >= i64::MIN as f64 && value < -(i64::MIN as f64)
        { return Ok(Some(value as i64)); }
    }
    Err(serde::de::Error::custom("remindAt must be an integer timestamp"))
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MirrorItem {
    pub id: String,
    pub text: String,
    #[serde(default, deserialize_with = "deserialize_reminder_timestamp")]
    pub remind_at: Option<i64>,
    pub status: String,
    pub deleted: bool,
    #[serde(default)]
    pub apple_reminder: bool,
}

impl MirrorItem {
    pub fn validate(&self) -> Result<(), String> {
        if self.id.is_empty() || self.id.len() > 256 || self.id.chars().any(char::is_control)
            || self.text.len() > 65536
            || !["todo", "pending", "done", "cancelled"].contains(&self.status.as_str())
            || self.remind_at.is_some_and(|at| !(1..=253402300799000).contains(&at))
        {
            return Err("invalid_tasks".into());
        }
        Ok(())
    }

    pub fn active(&self) -> bool {
        !self.deleted && ["todo", "pending"].contains(&self.status.as_str()) && self.remind_at.is_some()
    }

    pub fn signature(&self) -> Result<String, String> {
        serde_json::to_string(self).map_err(|_| "invalid_tasks".into())
    }
}

#[derive(Deserialize)]
struct TaskFile {
    version: u32,
    items: Vec<MirrorItem>,
}

/// Reject a malformed snapshot in its entirety. A missing/corrupt list must
/// never be interpreted as an intentional empty list or deletion request.
pub fn parse_tasks(text: &str) -> Result<Vec<MirrorItem>, String> {
    crate::task_schema::check_version(text)?;
    let data: TaskFile = serde_json::from_str(text).map_err(|_| "invalid_tasks")?;
    if data.version != 1 || data.items.len() > 100_000 {
        return Err("invalid_tasks".into());
    }
    let mut ids = BTreeSet::new();
    for item in &data.items {
        item.validate()?;
        if !ids.insert(&item.id) {
            return Err("invalid_tasks".into());
        }
    }
    Ok(data.items)
}

#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Occurrence {
    pub id: String,
    pub at: i64,
}

#[derive(Clone, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    pub version: u32,
    #[serde(default)]
    pub store_identity: String,
    pub enabled: bool,
    pub calendar_id: Option<String>,
    pub applied: BTreeMap<String, String>,
    pub managed_ids: BTreeSet<String>,
    pub last_synced_at: Option<i64>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub apple_item_ids: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub moved_reminders: Vec<Occurrence>,
}

impl Config {
    pub fn fresh() -> Self { Self { version: 1, ..Self::default() } }

    pub fn validate(&self) -> Result<(), String> {
        if self.version != 1 || (self.enabled && self.calendar_id.as_deref().unwrap_or("").is_empty()) {
            return Err("invalid_sync_settings".into());
        }
        let mut identifiers = BTreeSet::new();
        for (id, key) in &self.apple_item_ids {
            if key.is_empty() || key.len() > 2048 || key.chars().any(char::is_control)
                || !identifiers.insert(key) || !self.managed_ids.contains(id) || !self.applied.contains_key(id) {
                return Err("invalid_sync_settings".into());
            }
        }
        let mut moved = BTreeSet::new();
        for occurrence in &self.moved_reminders {
            if !moved.insert(&occurrence.id) || !self.apple_item_ids.contains_key(&occurrence.id)
                || !self.applied.get(&occurrence.id)
                    .and_then(|raw| serde_json::from_str::<MirrorItem>(raw).ok())
                    .is_some_and(|item| item.active() && item.remind_at == Some(occurrence.at)) {
                return Err("invalid_sync_settings".into());
            }
        }
        for (id, signature) in &self.applied {
            let item: MirrorItem = serde_json::from_str(signature).map_err(|_| "invalid_sync_settings")?;
            if &item.id != id || item.validate().is_err() {
                return Err("invalid_sync_settings".into());
            }
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn item() -> serde_json::Value {
        json!({"id":"test-id", "text":"Synthetic reminder", "status":"todo", "deleted":false,
            "remindAt":1800000000000_i64, "createdAt":1, "updatedAt":1, "notified":false})
    }

    #[test]
    fn invalid_or_unowned_move_evidence_is_not_accepted() {
        let mut legacy = json!({"version":1, "enabled":true, "calendarId":"test", "applied":{}, "managedIds":[]});
        let config: Config = serde_json::from_value(legacy.clone()).unwrap();
        assert!(config.validate().is_ok());
        legacy["appleItemIds"] = json!({"one":"old-id"});
        legacy["movedReminders"] = json!([{"id":"one","at":100}]);
        let invalid: Config = serde_json::from_value(legacy).unwrap();
        assert!(invalid.validate().is_err());
    }

    #[test]
    fn newer_store_never_produces_mirror_entries() {
        assert_eq!(parse_tasks(r#"{"version":2,"renamedItems":[]}"#).unwrap_err(), "task_schema_newer");
    }

    #[test]
    fn notification_and_schedule_changes_do_not_change_mirror_signature() {
        let a: MirrorItem = serde_json::from_value(item()).unwrap();
        let mut value = item(); value["notified"] = json!(true); value["updatedAt"] = json!(2);
        value["schedule"] = json!({"start":1,"end":2,"color":"blue"});
        let b: MirrorItem = serde_json::from_value(value).unwrap();
        assert_eq!(a.signature().unwrap(), b.signature().unwrap());
    }

    #[test]
    fn rejects_partial_invalid_and_duplicate_snapshots() {
        for text in ["", "{}", "{\"version\":1,\"items\":null}", "{\"version\":2,\"items\":[]}"] {
            assert!(parse_tasks(text).is_err());
        }
        let duplicate = json!({"version":1,"items":[item(),item()]}).to_string();
        assert!(parse_tasks(&duplicate).is_err());
        let mut invalid = item(); invalid["remindAt"] = json!("1800000000000");
        assert!(parse_tasks(&json!({"version":1,"items":[invalid]}).to_string()).is_err());
        assert!(parse_tasks("{\"version\":1,\"items\":[]}").unwrap().is_empty());
    }

    #[test]
    fn accepts_integral_legacy_reminders_without_relaxing_validation() {
        let document = |timestamp: &str| format!(
            r#"{{"version":1,"items":[{{"id":"legacy","text":"task","status":"todo","deleted":false,"remindAt":{timestamp}}}]}}"#
        );
        for timestamp in ["1800000000000", "1800000000000.0"] {
            let parsed = parse_tasks(&document(timestamp)).unwrap();
            assert_eq!(parsed[0].remind_at, Some(1_800_000_000_000));
        }
        for timestamp in ["1800000000000.5", "\"1800000000000\"", "0.0", "-1.0", "253402300799001.0", "9223372036854775808.0"] {
            assert!(parse_tasks(&document(timestamp)).is_err(), "must reject {timestamp}");
        }
        assert_eq!(parse_tasks(&document("null")).unwrap()[0].remind_at, None);
    }

    #[test]
    fn phone_origin_and_terminal_status_are_preserved() {
        let mut value = item(); value["appleReminder"] = json!(true); value["status"] = json!("done");
        let done = parse_tasks(&json!({"version":1,"items":[value]}).to_string()).unwrap();
        assert!(done[0].apple_reminder); assert!(!done[0].active());
    }
}
