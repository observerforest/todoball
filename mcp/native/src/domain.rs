//! Persisted task rules mirrored from src/core.js; MCP never edits scheduling intervals.
use serde_json::{Value, json};

pub const STATUSES: [&str; 4] = ["todo", "pending", "done", "cancelled"];
pub const NO_TAG: &str = "其他";

fn display_tag(tag: &str) -> &str { if tag == NO_TAG { "想法" } else { tag } }

pub fn string(value: &Value) -> String {
    match value { Value::String(s) => s.clone(), Value::Null => "null".into(), Value::Object(_) => "[object Object]".into(), Value::Array(values) => values.iter().map(|v| if v.is_null() { String::new() } else { string(v) }).collect::<Vec<_>>().join(","), _ => value.to_string() }
}

fn truthy(value: &Value) -> bool {
    match value { Value::Null => false, Value::Bool(v) => *v, Value::Number(v) => v.as_f64().is_some_and(|v| v != 0.0), Value::String(v) => !v.is_empty(), _ => true }
}

fn number(value: &Value) -> Value {
    // Keep integer JSON numbers exact, including values beyond f64's safe range.
    if let Value::Number(number) = value {
        if number.is_i64() || number.is_u64() { return value.clone(); }
    }
    let parsed = match value {
        Value::Null => Some(0.0), Value::Bool(v) => Some(if *v { 1.0 } else { 0.0 }),
        Value::Number(v) => v.as_f64(),
        Value::String(v) if v.trim().is_empty() => Some(0.0),
        Value::String(v) => v.trim().parse::<f64>().ok(), _ => None,
    };
    parsed.and_then(|number| {
        if number.is_finite() && number.fract() == 0.0 && number.abs() <= 9_007_199_254_740_992.0 {
            Some(serde_json::Number::from(number as i64))
        } else {
            serde_json::Number::from_f64(number)
        }
    }).map(Value::Number).unwrap_or(Value::Null)
}

pub fn timestamp(value: &Value) -> i64 { value.as_f64().unwrap_or(0.0) as i64 }
pub fn label(item: &Value, key: &str) -> String { string(&item[key]) }
pub fn status(item: &Value) -> &str { item["status"].as_str().unwrap_or("todo") }
pub fn active(item: &Value) -> bool { ["todo", "pending"].contains(&status(item)) }
pub fn visible(item: &Value) -> bool { item["deleted"] != true }

fn schedule(value: &Value) -> Value {
    let (Some(start), Some(end)) = (value["start"].as_f64(), value["end"].as_f64()) else { return Value::Null; };
    if end <= start || start.abs() > 8_640_000_000_000_000.0 || end.abs() > 8_640_000_000_000_000.0 { return Value::Null; }
    let color = value["color"].as_str().filter(|c| ["sage", "blue", "amber", "rose", "violet"].contains(c)).unwrap_or("blue");
    json!({ "start": value["start"], "end": value["end"], "color": color })
}

pub fn normalize(items: &[Value]) -> Vec<Value> {
    items.iter().filter(|item| !item["id"].is_null() && item["text"].is_string()).map(|item| {
        let created = item.get("createdAt").filter(|v| !v.is_null()).or_else(|| item.get("at")).unwrap_or(&Value::Null);
        let updated = item.get("updatedAt").filter(|v| !v.is_null()).or_else(|| item.get("at")).unwrap_or(&Value::Null);
        let mut result = json!({
            "id": string(&item["id"]), "text": item["text"],
            "tag": if truthy(&item["tag"]) { item["tag"].clone() } else { json!(NO_TAG) },
            "status": item["status"].as_str().filter(|v| STATUSES.contains(v)).unwrap_or("todo"),
            "createdAt": number(created), "updatedAt": number(updated),
            "remindAt": if truthy(&item["remindAt"]) { number(&item["remindAt"]) } else { Value::Null },
            "notified": truthy(&item["notified"]), "deleted": truthy(&item["deleted"]),
            "schedule": schedule(&item["schedule"]),
        });
        if item["appleReminder"] == true {
            result["appleReminder"] = json!(true);
            if item["phoneReminderAt"].is_number() { result["phoneReminderAt"] = item["phoneReminderAt"].clone(); }
        }
        result
    }).collect()
}

pub fn clean_tag(tag: &str) -> String {
    let tag = tag.strip_prefix('#').unwrap_or(tag).trim();
    if tag.is_empty() { NO_TAG.into() } else { tag.into() }
}

pub fn new_item(text: &str, tag: &str, reminder: Option<i64>, now: i64) -> Value {
    json!({ "id": uuid::Uuid::new_v4().to_string(), "text": text.trim(), "tag": clean_tag(tag),
        "status": "todo", "createdAt": now, "updatedAt": now, "remindAt": reminder,
        "notified": false, "deleted": false, "schedule": null })
}

pub fn touch(item: &mut Value, changes: &serde_json::Map<String, Value>, now: i64) {
    let clears_phone_time = changes.contains_key("remindAt") || changes.get("deleted") == Some(&json!(true))
        || changes.get("status").and_then(Value::as_str).is_some_and(|s| ["done", "cancelled"].contains(&s));
    let updated = now.max(timestamp(&item["updatedAt"]).saturating_add(1));
    let object = item.as_object_mut().expect("normalized task object");
    if clears_phone_time { object.remove("phoneReminderAt"); }
    object.extend(changes.clone());
    object.insert("updatedAt".into(), json!(updated));
}

pub fn merge(first: &[Value], second: &[Value], now: i64) -> Vec<Value> {
    let mut merged: Vec<Value> = Vec::new();
    let mut positions = std::collections::HashMap::<String, usize>::new();
    for item in normalize(first).into_iter().chain(normalize(second)) {
        let id = label(&item, "id");
        if let Some(&position) = positions.get(&id) {
            if timestamp(&item["updatedAt"]) > timestamp(&merged[position]["updatedAt"]) { merged[position] = item; }
        } else {
            positions.insert(id, merged.len());
            merged.push(item);
        }
    }
    let cutoff = now - 30 * 86_400_000;
    merged.retain(|item| !(item["deleted"] == true && timestamp(&item["updatedAt"]) < cutoff));
    merged.sort_by_key(|item| timestamp(&item["createdAt"]));
    merged
}

pub fn describe(item: &Value) -> String {
    let status = match status(item) { "pending" => "搁置", "done" => "完成", "cancelled" => "取消", _ => "待办" };
    let reminder = if truthy(&item["remindAt"]) {
        format!(" ⏰{}{}", crate::time::format_local(timestamp(&item["remindAt"])), if item["notified"] == true { "（已提醒）" } else { "" })
    } else { String::new() };
    format!("[{}] {status} #{} {}{reminder}", label(item, "id"), display_tag(&label(item, "tag")), label(item, "text"))
}

pub fn view_text(items: &[Value], now: i64) -> String {
    let mut lines = vec![crate::time::view_heading(now), String::new()];
    for selected_status in ["todo", "pending"] {
        let selected: Vec<_> = items.iter().filter(|item| visible(item) && status(item) == selected_status).collect();
        if selected.is_empty() { continue; }
        if selected_status == "pending" { lines.extend(["—— 搁置 ——".into(), String::new()]); }
        let mut groups: Vec<(String, Vec<&Value>)> = Vec::new();
        for item in selected {
            let tag = label(item, "tag");
            if let Some((_, members)) = groups.iter_mut().find(|(name, _)| name == &tag) { members.push(item); }
            else { groups.push((tag, vec![item])); }
        }
        groups.sort_by_key(|(tag, _)| tag == NO_TAG);
        for (tag, members) in groups {
            lines.push(format!("【{}】", display_tag(&tag)));
            for item in members {
                let reminder = if truthy(&item["remindAt"]) { format!("  ⏰ {}", crate::time::format_when(timestamp(&item["remindAt"]), now)) } else { String::new() };
                lines.push(format!("☐ {}{reminder}", label(item, "text")));
            }
            lines.push(String::new());
        }
    }
    if !items.iter().any(|item| visible(item) && active(item)) { lines.push("没有待办了".into()); }
    format!("{}\n", lines.join("\n").trim_end())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn normalization_preserves_integer_timestamp_representation() {
        for source in [
            r#"{"id":"integer","text":"task","createdAt":1800000000000,"updatedAt":1800000000001,"remindAt":1800000000002}"#,
            r#"{"id":"legacy","text":"task","createdAt":1800000000000.0,"updatedAt":1800000000001.0,"remindAt":1800000000002.0}"#,
        ] {
            let original: Value = serde_json::from_str(source).unwrap();
            let normalized = normalize(&[original]);
            let text = serde_json::to_string(&normalized).unwrap();
            assert!(!text.contains(".0"), "timestamps must serialize as integers: {text}");
            for field in ["createdAt", "updatedAt", "remindAt"] {
                assert!(normalized[0][field].as_i64().is_some(), "{field} must remain an integer");
            }
        }
        assert_eq!(number(&json!(u64::MAX)), json!(u64::MAX));
        assert_eq!(number(&json!(9_007_199_254_740_992.0)), json!(9_007_199_254_740_992_i64));
        assert_eq!(number(&json!(123.5)), json!(123.5));
        assert!(number(&json!(9_007_199_254_740_994.0)).as_i64().is_none());
    }
    #[test]
    fn metadata_survives_changes_and_reminder_reset_removes_only_phone_time() {
        let original = json!({"id":"a","text":"任务","status":"todo","updatedAt":9999,"appleReminder":true,"phoneReminderAt":123,"schedule":{"start":1,"end":2,"color":"rose"}});
        let mut item = normalize(&[original]).remove(0);
        touch(&mut item, json!({"text":"修改"}).as_object().unwrap(), 1000);
        assert_eq!(item["phoneReminderAt"], 123);
        assert_eq!(item["updatedAt"], 10000);
        touch(&mut item, json!({"remindAt":null,"notified":false}).as_object().unwrap(), 1000);
        assert!(item.get("phoneReminderAt").is_none());
        assert_eq!(item["appleReminder"], true);
        assert_eq!(item["schedule"]["color"], "rose");
    }
    #[test]
    fn latest_timestamp_wins_and_only_old_tombstones_are_pruned() {
        let now = 40 * 86_400_000;
        let cutoff = now - 30 * 86_400_000;
        let first = vec![json!({"id":"a","text":"最新","updatedAt":20,"createdAt":2}),json!({"id":"b","text":"过期删除","deleted":true,"updatedAt":cutoff - 1})];
        let second = vec![json!({"id":"a","text":"旧","updatedAt":10,"createdAt":2}),json!({"id":"c","text":"保留删除","deleted":true,"updatedAt":cutoff,"createdAt":1})];
        let result = merge(&first, &second, now);
        assert_eq!(result.len(), 2);
        assert_eq!(result[0]["id"], "c");
        assert_eq!(result[1]["text"], "最新");
    }
}
