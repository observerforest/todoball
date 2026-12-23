//! Pure observation holds the existing per-process settings lock. It cannot
//! create a task lock directory, configuration file, or a missing library.
use std::fs::{self, OpenOptions};
use std::io::Read;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

pub(super) fn snapshot(directory: &Path) -> Result<String, String> {
    let file = OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(directory.join(crate::storage::DATA_FILE)).map_err(|_| "tasks_unavailable")?;
    let metadata = file.metadata().map_err(|_| "tasks_unavailable")?;
    const MAX: u64 = 32 * 1024 * 1024;
    if !metadata.is_file() || metadata.len() > MAX { return Err("invalid_tasks".into()); }
    let mut raw = String::new();
    file.take(MAX + 1).read_to_string(&mut raw).map_err(|_| "tasks_unavailable")?;
    if raw.len() as u64 > MAX { return Err("invalid_tasks".into()); }
    crate::task_schema::check_version(&raw)?;
    Ok(raw)
}

pub(super) fn unchanged(directory: &Path, initial: &str, settings: &Path, before: &[u8]) -> Result<(), String> {
    if snapshot(directory)? != initial || fs::read(settings).map_err(|_| "settings_unavailable")? != before {
        return Err("data_conflict".into());
    }
    Ok(())
}
