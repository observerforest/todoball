//! The domain works on known task fields. The disk document also owns opaque
//! extensions, which must not pass through a floating-point JSON representation.
use serde_json::{Map, Value, value::{RawValue, to_raw_value}};
use std::collections::{BTreeMap, HashMap};

pub const NEWER: &str = "这份清单来自更新版本的 TodoBall，请更新后使用。";
const TASK_FIELDS: &[&str] = &[
    "id", "text", "tag", "status", "createdAt", "updatedAt", "at", "remindAt",
    "notified", "deleted", "appleReminder", "phoneReminderAt",
];
type Fields = BTreeMap<String, Box<RawValue>>;

fn newer_version(version: Option<&RawValue>) -> bool {
    version.and_then(|v| v.get().parse::<f64>().ok()).is_some_and(|v| v > 1.0)
}

pub fn requires_update(raw: &str) -> bool {
    let Ok(fields) = serde_json::from_str::<BTreeMap<String, &RawValue>>(raw) else { return false };
    newer_version(fields.get("version").copied())
}

fn known_values(fields: &Fields, keys: &[&str]) -> serde_json::Result<Map<String, Value>> {
    let mut values = Map::new();
    for &key in keys {
        if let Some(raw) = fields.get(key) {
            values.insert(key.to_owned(), serde_json::from_str(raw.get())?);
        }
    }
    Ok(values)
}

#[derive(Default)]
pub struct TaskDocument {
    root: Fields,
    pub items: Vec<Value>,
    originals: HashMap<String, (i64, Fields)>,
    opaque_rows: Vec<Box<RawValue>>,
}

impl TaskDocument {
    pub fn parse(raw: &str) -> Result<Self, String> {
        let root: Fields = serde_json::from_str(raw).map_err(|error| error.to_string())?;
        if newer_version(root.get("version").map(|v| v.as_ref())) { return Err(NEWER.into()); }
        Self::decode(root).map_err(|error| error.to_string())
    }

    fn decode(mut root: Fields) -> serde_json::Result<Self> {
        let rows = root.remove("items").unwrap_or_default();
        let rows: Vec<Box<RawValue>> = serde_json::from_str(rows.get())?;
        let mut document = Self { root, ..Self::default() };
        for row in rows {
            if !row.get().starts_with('{') {
                document.opaque_rows.push(row);
                continue;
            }
            let fields: Fields = serde_json::from_str(row.get())?;
            if fields.get("id").is_none_or(|id| id.get() == "null") ||
                fields.get("text").is_none_or(|text| !text.get().starts_with('"')) {
                document.opaque_rows.push(row);
                continue;
            }
            let mut known = known_values(&fields, TASK_FIELDS)?;
            if let Some(raw) = fields.get("schedule").filter(|s| s.get().starts_with('{')) {
                let schedule: Fields = serde_json::from_str(raw.get())?;
                known.insert("schedule".into(), Value::Object(known_values(&schedule, &["start", "end", "color"])?));
            }
            let item = crate::domain::normalize(&[Value::Object(known)]).pop().expect("task with id and text");
            let id = crate::domain::label(&item, "id");
            let updated = crate::domain::timestamp(&item["updatedAt"]);
            // Match domain::merge's winning row for duplicate IDs, including ties.
            if document.originals.get(&id).is_none_or(|(old, _)| updated > *old) {
                document.originals.insert(id, (updated, fields));
            }
            document.items.push(item);
        }
        Ok(document)
    }

    pub fn serialize(mut self, merged: &[Value]) -> serde_json::Result<String> {
        let mut rows = Vec::with_capacity(merged.len());
        for item in merged {
            let mut fields = self.originals.remove(&crate::domain::label(item, "id"))
                .map(|(_, fields)| fields).unwrap_or_default();
            // These optional known fields can be intentionally removed by an edit.
            for key in ["appleReminder", "phoneReminderAt"] {
                if item.get(key).is_none() { fields.remove(key); }
            }
            for (key, value) in item.as_object().expect("normalized task") {
                // No MCP tool edits schedules. Keep their full on-disk representation.
                if key == "schedule" && fields.contains_key(key) { continue; }
                fields.insert(key.clone(), to_raw_value(value)?);
            }
            rows.push(to_raw_value(&fields)?);
        }
        rows.append(&mut self.opaque_rows);
        self.root.insert("version".into(), to_raw_value(&1)?);
        self.root.insert("items".into(), to_raw_value(&rows)?);
        serde_json::to_string_pretty(&self.root)
    }
}
