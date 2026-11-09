//! Revision-checked personal notes; built-in instructions are embedded from the shared JS source at build time.
use std::{fs, path::Path, sync::OnceLock};
use serde_json::{Value, json};

const MAX_NOTES: usize = 8000;
const LEGACY_MAX_NOTES: usize = 16000;
const GENERATED: &str = include_str!("../generated/protocol-content.json");

#[derive(Debug)]
pub struct Protocol { pub notes: String, pub auto_collect: bool, pub revision: Option<String>, pub updated_at: Option<i64> }

fn validate(value: &Value, max_notes: usize) -> Result<Protocol, String> {
    let invalid = || "invalid_protocol".to_owned();
    if value["version"].as_f64() != Some(1.0) { return Err(invalid()); }
    let notes = value["notes"].as_str().filter(|s| s.encode_utf16().count() <= max_notes).ok_or_else(invalid)?;
    let auto_collect = match value.get("autoCollect") {
        Some(option) => option.as_bool().ok_or_else(invalid)?,
        None => false,
    };
    let revision = value["revision"].as_str().filter(|s| !s.is_empty() && s.encode_utf16().count() <= 128).ok_or_else(invalid)?;
    let updated = value["updatedAt"].as_f64().filter(|v| *v >= 0.0 && *v <= 9_007_199_254_740_991.0 && v.fract() == 0.0).ok_or_else(invalid)?;
    Ok(Protocol { notes: notes.into(), auto_collect, revision: Some(revision.into()), updated_at: Some(updated as i64) })
}

pub fn read(directory: &Path) -> Result<Protocol, String> {
    match fs::read_to_string(directory.join("protocol.json")) {
        Ok(raw) => validate(&serde_json::from_str(&raw).map_err(|_| "invalid_protocol")?, LEGACY_MAX_NOTES),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if directory.join(".protocol.json.icloud").exists() { return Err("protocol_not_ready".into()); }
            Ok(Protocol { notes: String::new(), auto_collect: false, revision: None, updated_at: None })
        }
        Err(error) => Err(error.to_string()),
    }
}

pub fn write(directory: &Path, home: &Path, notes: &str, expected_revision: Option<&str>) -> Result<Protocol, String> {
    let _guard = crate::protocol_lock::acquire(home)?;
    let current = read(directory)?;
    if current.revision.as_deref() != expected_revision { return Err("protocol_conflict".into()); }
    let next = json!({ "version":1, "notes":notes, "autoCollect":current.auto_collect, "revision":uuid::Uuid::new_v4().to_string(), "updatedAt":crate::time::now() });
    let value = validate(&next, MAX_NOTES)?;
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    crate::store::write_atomic(&directory.join("protocol.json"), &serde_json::to_string_pretty(&next).map_err(|error| error.to_string())?)?;
    Ok(value)
}

pub fn read_result(directory: &Path, language: &str) -> Result<Value, String> {
    let value = read(directory)?;
    static CONTENT: OnceLock<Value> = OnceLock::new();
    let content = CONTENT.get_or_init(|| serde_json::from_str(GENERATED).expect("generated protocol JSON"));
    let words = &content[if language == "en" { "en" } else { "zh" }];
    let base = words["builtin"].as_str().ok_or("invalid bundled protocol content")?;
    let auto_collect = words[if value.auto_collect { "autoCollectOn" } else { "autoCollectOff" }].as_str().ok_or("invalid bundled protocol content")?;
    let builtin = format!("{base}\n\n- {auto_collect}");
    let heading = words["personalHeading"].as_str().ok_or("invalid bundled protocol content")?;
    let empty = words["emptyNotes"].as_str().ok_or("invalid bundled protocol content")?;
    let full = format!("{builtin}\n\n## {heading}\n\n{}", if value.notes.is_empty() { empty } else { &value.notes });
    let updated = value.updated_at.map(crate::time::utc_iso).transpose()?.unwrap_or_else(|| "null".into());
    Ok(json!({
        "content":[{"type":"text","text":format!("{full}\n\nrevision: {}\nupdated_at: {updated}", serde_json::to_string(&value.revision).unwrap())}],
        "structuredContent": {"protocol_version":1,"builtin_protocol":builtin,"personal_notes":value.notes,"auto_collect":value.auto_collect,"revision":value.revision,"updated_at":value.updated_at,"full_protocol":full}
    }))
}

pub fn write_result(directory: &Path, home: &Path, notes: &str, expected: Option<&str>) -> Result<Value, String> {
    let saved = write(directory, home, notes, expected)?;
    let revision = saved.revision.as_deref().ok_or("invalid_protocol")?;
    Ok(json!({ "content":[{"type":"text","text":format!("个人约定已保存。revision: {revision}\n内置说明和待办未改动。")}],
        "structuredContent":{"personal_notes":saved.notes,"auto_collect":saved.auto_collect,"revision":saved.revision,"updated_at":saved.updated_at} }))
}

pub fn error_message(error: &str) -> &'static str {
    if error.contains("protocol_conflict") { "protocol_conflict: 约定已更新。请先 read_protocol，合并用户要改的部分后再提交新 revision；不要盲目覆盖。" }
    else if error.contains("protocol_busy") { "protocol_busy: 另一处正在保存，请稍后重新读取协议再试。" }
    else if error.contains("protocol_not_ready") { "protocol_not_ready: iCloud 中的约定尚未下载。请在电脑上打开 TodoBall，等文件下载后重新读取；不要将其当成空约定覆盖。" }
    else { "protocol_storage_error: 无法读写个人约定，未确认保存成功。请检查数据文件与目录权限。" }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn auto_collect_defaults_off_and_accepts_only_booleans() {
        let mut raw = json!({"version":1,"notes":"","revision":"r1","updatedAt":1});
        assert!(!validate(&raw, MAX_NOTES).unwrap().auto_collect);
        for enabled in [true, false] {
            raw["autoCollect"] = json!(enabled);
            assert_eq!(validate(&raw, MAX_NOTES).unwrap().auto_collect, enabled);
        }
        for invalid in [Value::Null, json!(0), json!("false"), json!([]), json!({})] {
            raw["autoCollect"] = invalid;
            assert!(validate(&raw, MAX_NOTES).is_err());
        }
    }

    #[test]
    fn personal_note_writes_preserve_auto_collect_and_report_it() {
        let home = std::env::temp_dir().join(format!("float-native-protocol-{}", uuid::Uuid::new_v4()));
        let directory = home.join("data");
        assert!(!read(&directory).unwrap().auto_collect);
        fs::create_dir_all(&directory).unwrap();
        for enabled in [true, false] {
            let raw = json!({"version":1,"notes":"old notes","autoCollect":enabled,"revision":"r1","updatedAt":1});
            fs::write(directory.join("protocol.json"), raw.to_string()).unwrap();
            let saved = write_result(&directory, &home, "new notes", Some("r1")).unwrap();
            assert_eq!(saved["structuredContent"]["auto_collect"], json!(enabled));
            let stored = read(&directory).unwrap();
            assert_eq!(stored.auto_collect, enabled);
            assert_eq!(stored.notes, "new notes");
            assert_ne!(stored.revision.as_deref(), Some("r1"));
        }
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn utf16_limits_preserve_legacy_notes_without_allowing_oversized_new_writes() {
        let raw = |notes: String| json!({"version":1,"notes":notes,"revision":"r1","updatedAt":1});
        assert!(validate(&raw("😀".repeat(4000)), MAX_NOTES).is_ok());
        assert!(validate(&raw("😀".repeat(4001)), MAX_NOTES).is_err());
        assert!(validate(&raw("a".repeat(16000)), LEGACY_MAX_NOTES).is_ok());
        assert!(validate(&raw("a".repeat(16001)), LEGACY_MAX_NOTES).is_err());
    }
}
