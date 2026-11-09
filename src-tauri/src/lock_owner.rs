//! Identify the process that created a lock, without treating age as expiry.
use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;
use std::time::UNIX_EPOCH;

#[derive(Debug, PartialEq)]
pub(super) enum ProcessIdentity {
    Exited,
    Running(u64),
    Unknown,
}

#[cfg(unix)]
fn parse_start_time(text: &str) -> Option<u64> {
    let parts: Vec<_> = text.split_whitespace().collect();
    if parts.len() != 5 { return None; }
    let month = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
        .iter().position(|month| *month == parts[1])? as i64 + 1;
    let day = parts[2].parse::<i64>().ok()?;
    let year = parts[4].parse::<i64>().ok()?;
    let clock: Vec<_> = parts[3].split(':').map(str::parse::<i64>).collect::<Result<_, _>>().ok()?;
    if !(1970..=9999).contains(&year) || !(1..=31).contains(&day) || clock.len() != 3
        || !(0..24).contains(&clock[0]) || !(0..60).contains(&clock[1]) || !(0..60).contains(&clock[2]) { return None; }
    // Gregorian civil date to days since 1970-01-01; ps is forced to UTC/C locale.
    let y = year - i64::from(month <= 2);
    let era = y / 400;
    let yoe = y - era * 400;
    let m = month + if month > 2 { -3 } else { 9 };
    let days = era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + (153 * m + 2) / 5 + day - 1 - 719468;
    u64::try_from((days * 86400 + clock[0] * 3600 + clock[1] * 60 + clock[2]) * 1000).ok()
}

pub(super) fn process_identity(pid: u32) -> ProcessIdentity {
    #[cfg(unix)]
    {
        let output = Command::new("/bin/ps").args(["-p", &pid.to_string(), "-o", "lstart="])
            .env("LC_ALL", "C").env("TZ", "UTC").output();
        match output {
            Ok(out) if out.status.success() && out.stderr.is_empty() => parse_start_time(&String::from_utf8_lossy(&out.stdout))
                .map(ProcessIdentity::Running).unwrap_or(ProcessIdentity::Unknown),
            Ok(out) if out.status.code() == Some(1) && out.stdout.is_empty() && out.stderr.is_empty() => ProcessIdentity::Exited,
            _ => ProcessIdentity::Unknown,
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Missing PID is distinct from access denied or an unsupported process query.
        let script = format!("try {{ $p = [System.Diagnostics.Process]::GetProcessById({pid}); [Console]::Write($p.StartTime.ToUniversalTime().ToFileTimeUtc()); exit 0 }} catch [System.ArgumentException] {{ exit 3 }} catch {{ exit 2 }}");
        match Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", &script])
            .creation_flags(0x08000000).output() {
            Ok(out) if out.status.success() && out.stderr.is_empty() => String::from_utf8_lossy(&out.stdout).trim().parse::<u64>().ok()
                .and_then(|ticks| ticks.checked_sub(116444736000000000)).map(|ticks| ProcessIdentity::Running(ticks / 10000))
                .unwrap_or(ProcessIdentity::Unknown),
            Ok(out) if out.status.code() == Some(3) => ProcessIdentity::Exited,
            _ => ProcessIdentity::Unknown,
        }
    }
    #[cfg(not(any(unix, windows)))]
    { let _ = pid; ProcessIdentity::Unknown }
}

pub(super) fn owner_metadata() -> String {
    static START: OnceLock<Option<u64>> = OnceLock::new();
    let started = START.get_or_init(|| match process_identity(std::process::id()) {
        ProcessIdentity::Running(start) => Some(start), _ => None,
    });
    serde_json::json!({ "version": 1, "startedAt": started }).to_string()
}

fn can_reclaim(raw: &str, created: Option<u64>, identity: ProcessIdentity) -> bool {
    match identity {
        ProcessIdentity::Exited => true,
        ProcessIdentity::Unknown => false,
        ProcessIdentity::Running(start) => {
            if raw.is_empty() {
                // Legacy markers had no identity. Only a process born AFTER the
                // marker's creation can be proven unrelated. Never use lock age.
                return created.is_some_and(|birth| start > birth.saturating_add(1000));
            }
            serde_json::from_str::<serde_json::Value>(raw).ok().is_some_and(|value|
                value["version"] == 1 && value["startedAt"].as_u64().is_some_and(|old| old != start))
        }
    }
}

pub(super) fn owner_is_gone(marker: &Path, pid: u32) -> bool {
    let Ok(metadata) = fs::symlink_metadata(marker) else { return false; };
    if !metadata.file_type().is_file() || metadata.len() > 1024 { return false; }
    let Ok(raw) = fs::read_to_string(marker) else { return false; };
    let created = metadata.created().ok().and_then(|date| date.duration_since(UNIX_EPOCH).ok())
        .and_then(|duration| u64::try_from(duration.as_millis()).ok());
    can_reclaim(&raw, created, process_identity(pid))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn identity_distinguishes_reused_pids_without_expiring_a_live_writer() {
        let marker = r#"{"version":1,"startedAt":1000}"#;
        assert!(!can_reclaim(marker, Some(0), ProcessIdentity::Running(1000)));
        assert!(can_reclaim(marker, Some(0), ProcessIdentity::Running(2000)));
        assert!(!can_reclaim(marker, Some(0), ProcessIdentity::Unknown));
        assert!(can_reclaim(marker, None, ProcessIdentity::Exited));
        assert!(!can_reclaim("broken", Some(0), ProcessIdentity::Running(2000)));
        assert!(!can_reclaim(r#"{"version":1,"startedAt":null}"#, Some(0), ProcessIdentity::Running(2000)));
    }
    #[test]
    fn legacy_markers_need_proof_the_current_process_was_born_later() {
        assert!(can_reclaim("", Some(1000), ProcessIdentity::Running(3000)));
        assert!(!can_reclaim("", Some(2000), ProcessIdentity::Running(1000)));
        assert!(!can_reclaim("", None, ProcessIdentity::Running(3000)));
    }
    #[cfg(unix)]
    #[test]
    fn ps_dates_are_parsed_in_utc() {
        assert_eq!(parse_start_time("Thu Jan  1 00:00:00 1970"), Some(0));
        assert_eq!(parse_start_time("Tue Nov 14 22:13:20 2023"), Some(1700000000000));
        assert_eq!(parse_start_time("Thu Jan 1 25:00:00 2026"), None);
    }
    #[test]
    fn current_process_has_a_known_identity() {
        assert!(matches!(process_identity(std::process::id()), ProcessIdentity::Running(_)));
    }
}
