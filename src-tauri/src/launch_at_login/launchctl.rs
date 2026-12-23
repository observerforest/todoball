//! Query only this user's launchd overrides. Never load, enable or kick-start a job.
use super::{Check, Status};
use std::{
    io::Read,
    process::{Command, Stdio},
    sync::{atomic::{AtomicBool, Ordering}, mpsc},
    thread,
    time::Duration,
};

const LIMIT: u64 = 256 * 1024;
const TIMEOUT: Duration = Duration::from_secs(2);
static QUERY_ACTIVE: AtomicBool = AtomicBool::new(false);

fn parse(output: &str) -> Check<bool> {
    let (entries, tail) = output.trim()
        .strip_prefix("disabled services = {")
        .and_then(|list| list.split_once('}'))
        .ok_or(Status::Unavailable)?;
    let blocked = parse_entries(entries)?;
    if !tail.trim().is_empty() {
        let other = tail.trim().strip_prefix("login item services = {")
            .and_then(|list| list.strip_suffix('}')).ok_or(Status::Unavailable)?;
        // A second service with our label cannot be attributed to this agent.
        if parse_entries(other)?.is_some() { return Err(Status::Unavailable); }
    }
    Ok(blocked.unwrap_or(false))
}

fn parse_entries(entries: &str) -> Check<Option<bool>> {
    let mut matched = None;
    for line in entries.lines().map(str::trim).filter(|s| !s.is_empty()) {
        let (key, value) = line.split_once("=>").ok_or(Status::Unavailable)?;
        let name = key.trim().strip_prefix('"').and_then(|s| s.strip_suffix('"'))
            .filter(|s| !s.is_empty() && !s.contains('"')).ok_or(Status::Unavailable)?;
        let blocked = match value.trim() {
            "disabled" | "true" => true,
            "enabled" | "false" => false,
            _ => return Err(Status::Unavailable),
        };
        if name == "com.threavity.todoball" && matched.replace(blocked).is_some() {
            return Err(Status::Unavailable);
        }
    }
    Ok(matched)
}

fn read_output(source: impl Read) -> Check<bool> {
    let mut bytes = Vec::new();
    source.take(LIMIT + 1).read_to_end(&mut bytes).map_err(|_| Status::Unavailable)?;
    if bytes.len() as u64 > LIMIT { return Err(Status::Unavailable); }
    parse(std::str::from_utf8(&bytes).map_err(|_| Status::Unavailable)?)
}

fn query(uid: u32) -> Check<bool> {
    let mut child = Command::new("/bin/launchctl")
        .arg("print-disabled").arg(format!("gui/{uid}"))
        .stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|_| Status::Unavailable)?;
    let result = child.stdout.take().ok_or(Status::Unavailable).and_then(read_output);
    if !child.wait().map_err(|_| Status::Unavailable)?.success() {
        return Err(Status::Unavailable);
    }
    result
}

struct Active(&'static AtomicBool);
impl Drop for Active {
    fn drop(&mut self) { self.0.store(false, Ordering::Release); }
}

// The worker owns the child before it starts. On timeout the caller stops, and
// that same worker keeps the slot until it can reap the child without signals.
fn bounded(active: &'static AtomicBool, timeout: Duration,
           work: impl FnOnce() -> Check<bool> + Send + 'static) -> Check<bool> {
    active.compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
        .map_err(|_| Status::Unavailable)?;
    let guard = Active(active);
    let (tx, rx) = mpsc::sync_channel(1);
    thread::Builder::new().spawn(move || {
        let result = work();
        drop(guard);
        let _ = tx.send(result);
    }).map_err(|_| Status::Unavailable)?;
    rx.recv_timeout(timeout).map_err(|_| Status::Unavailable)?
}

pub(super) fn blocked(uid: u32) -> Check<bool> {
    bounded(&QUERY_ACTIVE, TIMEOUT, move || query(uid))
}

#[cfg(test)]
#[path = "launchctl_tests.rs"]
mod tests;
