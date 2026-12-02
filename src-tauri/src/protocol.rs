//! Personal agent conventions. App instructions remain part of the application.
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;


pub const FILE: &str = "protocol.json";
const MAX_NOTES_LENGTH: usize = 8000;
// Read legacy notes without truncation; only new writes use the lower limit.
const LEGACY_NOTES_LENGTH: usize = 16000;

fn validate(raw: &str, max_notes_length: usize) -> Result<serde_json::Value, String> {
    let value: serde_json::Value = serde_json::from_str(raw).map_err(|_| "invalid_protocol")?;
    let valid = value["version"].as_u64() == Some(1)
        && value["notes"].as_str().is_some_and(|s| s.encode_utf16().count() <= max_notes_length)
        && value.get("autoCollect").is_none_or(serde_json::Value::is_boolean)
        && value["revision"].as_str().is_some_and(|s| !s.is_empty() && s.encode_utf16().count() <= 128)
        && value["updatedAt"].as_u64().is_some_and(|n| n <= 9_007_199_254_740_991);
    if !valid { return Err("invalid_protocol".into()); }
    Ok(value)
}

fn read_revision(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(raw) => Ok(validate(&raw, LEGACY_NOTES_LENGTH)?["revision"].as_str().map(str::to_owned)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if path.with_file_name(".protocol.json.icloud").exists() { return Err("protocol_not_ready".into()); }
            Ok(None)
        },
        Err(error) => Err(error.to_string()),
    }
}

/// Replace personal conventions only if the reader's revision is still current.
/// A local per-user lock is shared with MCP; it is not synced through iCloud.
#[tauri::command]
pub async fn write_protocol(app: tauri::AppHandle, json: String, expected_revision: Option<String>) -> Result<(), String> {
    crate::storage::on_worker(app, move |app, storage| {
        let value = validate(&json, MAX_NOTES_LENGTH)?;
        let home = app.path().home_dir().map_err(|e| e.to_string())?;
        let _guard = crate::protocol_lock::acquire(&home)?;
        let path = storage.dir.join(FILE);
        if read_revision(&path)? != expected_revision { return Err("protocol_conflict".into()); }
        if value["revision"].as_str() == expected_revision.as_deref() { return Err("invalid_protocol".into()); }
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
        let temporary = storage.dir.join(format!(".protocol.{}.{stamp}.tmp", std::process::id()));
        let result = fs::write(&temporary, json).and_then(|_| fs::rename(&temporary, &path));
        if result.is_err() { let _ = fs::remove_file(temporary); }
        result.map_err(|e| e.to_string())
    }).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_collect_is_optional_and_explicit_values_must_be_booleans() {
        let mut value = serde_json::json!({ "version": 1, "notes": "", "revision": "r1", "updatedAt": 1 });
        let legacy = validate(&value.to_string(), MAX_NOTES_LENGTH).unwrap();
        assert!(legacy.get("autoCollect").is_none());
        assert!(!legacy["autoCollect"].as_bool().unwrap_or(false));
        for enabled in [true, false] {
            value["autoCollect"] = serde_json::json!(enabled);
            assert_eq!(validate(&value.to_string(), MAX_NOTES_LENGTH).unwrap(), value);
        }
        for invalid in [serde_json::Value::Null, serde_json::json!(0), serde_json::json!("false"), serde_json::json!([]), serde_json::json!({})] {
            value["autoCollect"] = invalid;
            assert!(validate(&value.to_string(), MAX_NOTES_LENGTH).is_err());
        }
    }

    #[test]
    fn new_limit_preserves_legacy_reads_and_counts_utf16_like_the_editor() {
        let raw = |notes: &str| serde_json::json!({ "version": 1, "notes": notes, "revision": "r1", "updatedAt": 1 }).to_string();
        assert!(validate(&raw(&"a".repeat(8000)), MAX_NOTES_LENGTH).is_ok());
        assert!(validate(&raw(&"a".repeat(8001)), MAX_NOTES_LENGTH).is_err());
        assert!(validate(&raw(&"a".repeat(16000)), LEGACY_NOTES_LENGTH).is_ok());
        assert!(validate(&raw(&"a".repeat(16001)), LEGACY_NOTES_LENGTH).is_err());
        assert!(validate(&raw(&"😀".repeat(4000)), MAX_NOTES_LENGTH).is_ok());
        assert!(validate(&raw(&"😀".repeat(4001)), MAX_NOTES_LENGTH).is_err());
    }
}
