//! Conditional protocol responses built from one validated snapshot and bundled instructions.
use std::sync::OnceLock;
use serde_json::{Value, json};
use crate::{protocol::Protocol, protocol_version::content_version};

const GENERATED: &str = include_str!("../generated/protocol-content.json");

fn messages(language: &str) -> &'static Value {
    static CONTENT: OnceLock<Value> = OnceLock::new();
    let content = CONTENT.get_or_init(|| serde_json::from_str(GENERATED).expect("generated protocol JSON"));
    &content[language]
}

/// Missing personal conventions must never look like a valid empty or unchanged revision.
pub fn offline_result(language: &str) -> Result<Value, String> {
    let base = messages(language)["builtin"].as_str().ok_or("invalid bundled protocol content")?;
    let notice = if language == "en" {
        "iCloud is unavailable. Personal conventions and the automatic collection setting are unknown. Only save explicit requests as new items on this Mac. Read the full protocol again when online."
    } else {
        "iCloud 暂时不可用，个人约定和自动收集设置无法读取。仅在用户明确要求时新增，先存在这台 Mac 上。恢复后重新读取完整协议。"
    };
    Ok(json!({"content":[{"type":"text","text":format!("{notice}\n\n{base}")}]}))
}

pub fn read_result(value: Protocol, language: &str, known_version: Option<&str>) -> Result<Value, String> {
    let words = messages(language);
    let base = words["builtin"].as_str().ok_or("invalid bundled protocol content")?;
    let auto_collect = words[if value.auto_collect { "autoCollectOn" } else { "autoCollectOff" }].as_str().ok_or("invalid bundled protocol content")?;
    let builtin = format!("{base}\n\n- {auto_collect}");
    let heading = words["personalHeading"].as_str().ok_or("invalid bundled protocol content")?;
    let empty = words["emptyNotes"].as_str().ok_or("invalid bundled protocol content")?;
    let full = format!("{builtin}\n\n## {heading}\n\n{}", if value.notes.is_empty() { empty } else { &value.notes });
    let version = content_version(language, &full, &value.notes, value.auto_collect);
    let unchanged = known_version == Some(version.as_str());
    let updated = value.updated_at.map(crate::time::utc_iso).transpose()?.unwrap_or_else(|| "null".into());
    let footer = format!("content_version: {version}\nunchanged: {unchanged}\nrevision: {}\nupdated_at: {updated}", serde_json::to_string(&value.revision).unwrap());
    let mut metadata = json!({"protocol_version":1,"content_version":version,"unchanged":unchanged,"revision":value.revision,"updated_at":value.updated_at});
    let message = if unchanged {
        if language == "en" { "Protocol unchanged. Use the contents you remember." } else { "协议未变化，沿用已记住的内容。" }
    } else {
        metadata["builtin_protocol"] = json!(builtin);
        metadata["personal_notes"] = json!(value.notes);
        metadata["auto_collect"] = json!(value.auto_collect);
        metadata["full_protocol"] = json!(full);
        &full
    };
    Ok(json!({"content":[{"type":"text","text":format!("{message}\n\n{footer}")}],"structuredContent":metadata}))
}
