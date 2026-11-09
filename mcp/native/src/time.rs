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

/// Parse reminders; a date without a time uses the operation's local hour, minute and second.
pub fn parse_time(raw: &str) -> Result<i64, String> {
    parse_time_at(raw, &Local::now())
}

/// Keep the clock injectable for deterministic tests and resolve the target date
/// in the same local timezone (whose offset can differ across daylight saving time).
fn parse_time_at<Tz: TimeZone>(raw: &str, reference: &DateTime<Tz>) -> Result<i64, String> {
    let value = raw.trim().replacen(' ', "T", 1);
    if let Ok(date) = DateTime::parse_from_rfc3339(&value) { return Ok(date.timestamp_millis()); }
    for format in ["%Y-%m-%dT%H:%M%:z", "%Y-%m-%dT%H:%M%z", "%Y-%m-%dT%H:%M:%S%.f%z"] {
        if let Ok(date) = DateTime::parse_from_str(&value, format) { return Ok(date.timestamp_millis()); }
    }
    for format in ["%Y-%m-%dT%H:%M:%S%.f", "%Y-%m-%dT%H:%M"] {
        if let Ok(date) = NaiveDateTime::parse_from_str(&value, format) {
            if let Some(local) = reference.timezone().from_local_datetime(&date).earliest() { return Ok(local.timestamp_millis()); }
        }
    }
    if let Ok(date) = NaiveDate::parse_from_str(&value, "%Y-%m-%d") {
        let wall_time = date.and_hms_opt(reference.hour(), reference.minute(), reference.second()).unwrap();
        let zone = reference.timezone();
        let candidates = match zone.from_local_datetime(&wall_time) {
            chrono::LocalResult::Single(local) => vec![local],
            chrono::LocalResult::Ambiguous(first, second) => vec![first, second],
            chrono::LocalResult::None => Vec::new(),
        };
        // Some local timezone backends order ambiguous offsets rather than instants.
        // Round-trip candidates also rejects a normalized time on a skipped DST boundary.
        if let Some(timestamp) = candidates.into_iter().map(|local| local.timestamp_millis())
            .filter(|timestamp| zone.timestamp_millis_opt(*timestamp).single()
                .is_some_and(|local| local.naive_local() == wall_time)).min()
        {
            return Ok(timestamp);
        }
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
    format!("TodoBall · 更新于 {}月{}日 {:02}:{:02}", date.month(), date.day(), date.hour(), date.minute())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn date_only_keeps_selected_date_and_current_local_time() {
        for offset in ["+08:00", "-07:00"] {
            let reference = DateTime::parse_from_rfc3339(&format!("2026-11-08T14:31:09.678{offset}")).unwrap();
            let expected = DateTime::parse_from_rfc3339(&format!("2030-01-02T14:31:09{offset}")).unwrap();
            assert_eq!(parse_time_at("2030-01-02", &reference).unwrap(), expected.timestamp_millis());
            assert_eq!(parse_time_at("  2030-01-02  ", &reference).unwrap(), expected.timestamp_millis());
        }
        let midnight = DateTime::parse_from_rfc3339("2026-11-08T00:00:00.999+08:00").unwrap();
        let expected = DateTime::parse_from_rfc3339("2030-01-02T00:00:00+08:00").unwrap();
        assert_eq!(parse_time_at("2030-01-02", &midnight).unwrap(), expected.timestamp_millis());
    }

    #[test]
    fn explicit_times_do_not_inherit_operation_clock() {
        let reference = DateTime::parse_from_rfc3339("2026-11-08T14:31:09.678+08:00").unwrap();
        for (input, expected) in [
            ("2030-01-02T09:45", "2030-01-02T09:45:00+08:00"),
            ("2030-01-02 09:45:12.123", "2030-01-02T09:45:12.123+08:00"),
            ("2030-01-02T09:45:12.123-07:00", "2030-01-02T09:45:12.123-07:00"),
        ] {
            assert_eq!(parse_time_at(input, &reference).unwrap(), DateTime::parse_from_rfc3339(expected).unwrap().timestamp_millis());
        }
        for invalid in ["2030-02-30", "2030-13-02", "not-a-date"] {
            assert!(parse_time_at(invalid, &reference).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn date_only_uses_target_timezone_offset_and_dst_rules() {
        // A child-only timezone avoids changing the process-wide clock used by parallel tests.
        if std::env::var_os("TODOBALL_TEST_NEW_YORK").is_none() {
            let output = std::process::Command::new(std::env::current_exe().unwrap())
                .args(["--exact", "time::tests::date_only_uses_target_timezone_offset_and_dst_rules", "--nocapture"])
                .env("TZ", "America/New_York").env("TODOBALL_TEST_NEW_YORK", "1")
                .output().unwrap();
            assert!(output.status.success(), "{}{}", String::from_utf8_lossy(&output.stdout), String::from_utf8_lossy(&output.stderr));
            return;
        }
        let reference = Local.with_ymd_and_hms(2030, 1, 2, 14, 31, 9).unwrap();
        let expected = DateTime::parse_from_rfc3339("2030-07-02T14:31:09-04:00").unwrap();
        assert_eq!(parse_time_at("2030-07-02", &reference).unwrap(), expected.timestamp_millis());
        for minute in [0, 30] {
            let before_gap = Local.with_ymd_and_hms(2030, 1, 2, 2, minute, 0).unwrap();
            assert!(parse_time_at("2030-03-10", &before_gap).is_err());
        }
        let before_overlap = Local.with_ymd_and_hms(2030, 1, 2, 1, 30, 0).unwrap();
        let earlier = DateTime::parse_from_rfc3339("2030-11-03T01:30:00-04:00").unwrap();
        assert_eq!(parse_time_at("2030-11-03", &before_overlap).unwrap(), earlier.timestamp_millis());
        let after_overlap = Local.with_ymd_and_hms(2030, 1, 2, 2, 0, 0).unwrap();
        let expected = DateTime::parse_from_rfc3339("2030-11-03T02:00:00-05:00").unwrap();
        assert_eq!(parse_time_at("2030-11-03", &after_overlap).unwrap(), expected.timestamp_millis());
    }
}
