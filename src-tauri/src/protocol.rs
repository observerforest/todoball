//! Personal agent conventions. App instructions remain part of the application.
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::Manager;

use crate::storage::Storage;

pub const FILE: &str = "protocol.json";

fn validate(raw: &str) -> Result<serde_json::Value, String> {
    let value: serde_json::Value = serde_json::from_str(raw).map_err(|_| "invalid_protocol")?;
    let valid = value["version"].as_u64() == Some(1)
        && value["notes"].as_str().is_some_and(|s| s.encode_utf16().count() <= 16000)
        && value["revision"].as_str().is_some_and(|s| !s.is_empty() && s.encode_utf16().count() <= 128)
        && value["updatedAt"].as_u64().is_some_and(|n| n <= 9_007_199_254_740_991);
    if !valid { return Err("invalid_protocol".into()); }
    Ok(value)
}

fn read_revision(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(raw) => Ok(validate(&raw)?["revision"].as_str().map(str::to_owned)),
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
pub fn write_protocol(app: tauri::AppHandle, storage: tauri::State<Storage>, json: String, expected_revision: Option<String>) -> Result<(), String> {
    let value = validate(&json)?;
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
}
