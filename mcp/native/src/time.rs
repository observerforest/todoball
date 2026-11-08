use chrono::{DateTime, Datelike, Local, NaiveDate, NaiveDateTime, TimeZone, Timelike, Utc};

pub fn now() -> i64 { Utc::now().timestamp_millis() }

pub fn format_local(milliseconds: i64) -> String {
    Local.timestamp_millis_opt(milliseconds).single()
        .map(|date| date.format("%Y-%m-%d %H:%M").to_string()).unwrap_or_else(|| "Invalid Date".into())
}

pub fn utc_iso(milliseconds: i64) -> Result<String, String> {
    Utc.timestamp_millis_opt(milliseconds).single()
        .map(|date| date.to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
        .ok_or_else(|| "invalid_protocol".into())
}

/// Parse documented ISO reminders, preserving explicit offsets and local wall-clock input.
pub fn parse_time(raw: &str) -> Result<i64, String> {
    let value = raw.trim().replacen(' ', "T", 1);
    if let Ok(date) = DateTime::parse_from_rfc3339(&value) { return Ok(date.timestamp_millis()); }
    for format in ["%Y-%m-%dT%H:%M%:z", "%Y-%m-%dT%H:%M%z", "%Y-%m-%dT%H:%M:%S%.f%z"] {
        if let Ok(date) = DateTime::parse_from_str(&value, format) { return Ok(date.timestamp_millis()); }
    }
    for format in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M"] {
        if let Ok(date) = NaiveDateTime::parse_from_str(&value, format) {
            if let Some(local) = Local.from_local_datetime(&date).earliest() { return Ok(local.timestamp_millis()); }
        }
    }
    if let Ok(date) = NaiveDate::parse_from_str(&value, "%Y-%m-%d") {
        return Ok(date.and_hms_opt(0, 0, 0).unwrap().and_utc().timestamp_millis());
    }
    Err(format!("看不懂的时间：{raw}。请用 2026-11-08T15:00 这种格式（本地时间）。"))
}

pub fn format_when(milliseconds: i64, reference: i64) -> String {
    let Some(date) = Local.timestamp_millis_opt(milliseconds).single() else { return "Invalid Date".into(); };
    let Some(today) = Local.timestamp_millis_opt(reference).single() else { return "Invalid Date".into(); };
    let days = date.date_naive().signed_duration_since(today.date_naive()).num_days();
    let day = match days { -1 => "昨天".into(), 0 => "今天".into(), 1 => "明天".into(), 2 => "后天".into(), _ => format!("{}/{}", date.month(), date.day()) };
    format!("{day} {:02}:{:02}", date.hour(), date.minute())
}

pub fn current_line() -> String {
    let zone = iana_time_zone::get_timezone().unwrap_or_else(|_| Local::now().format("%:z").to_string());
    format!("现在是 {}（{zone}）", format_local(now()))
}

pub fn view_heading(reference: i64) -> String {
    let date = Local.timestamp_millis_opt(reference).single().unwrap_or_else(Local::now);
    format!("浮签 · 更新于 {}月{}日 {:02}:{:02}", date.month(), date.day(), date.hour(), date.minute())
}
