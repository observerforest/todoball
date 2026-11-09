//! Compare and save a desktop snapshot while holding the same task lock as MCP.
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;

fn read_current(directory: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(directory.join("todos.json")) {
        Ok(raw) => Ok(Some(raw)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if directory.join(".todos.json.icloud").exists() { return Err("file_not_ready".into()); }
            Ok(None)
        }
        Err(error) => Err(error.to_string()),
    }
}

fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let name = path.file_name().ok_or("invalid data path")?.to_string_lossy();
    let temporary = path.with_file_name(format!(".{name}.desktop.{}-{}.tmp", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let result = fs::write(&temporary, content).and_then(|_| fs::rename(&temporary, path));
    if result.is_err() { let _ = fs::remove_file(&temporary); }
    result.map_err(|error| error.to_string())
}

/// `Some(expected)` enables CAS (`Some(None)` means no prior file); `None` is the legacy unconditional API.
pub fn save(home: &Path, directory: &Path, json: &str, view: &str, expected: Option<Option<&str>>) -> Result<Option<SystemTime>, String> {
    let _lock = crate::protocol_lock::acquire_tasks(home)?;
    let current = read_current(directory)?;
    if expected.is_some_and(|expected| current.as_deref() != expected) {
        return Err("data_conflict".into());
    }
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    write_atomic(&directory.join("todos.json"), json)?;
    write_atomic(&directory.join("待办.txt"), view)?;
    // Capture our write before releasing the lock. Looking this up later could
    // accidentally acknowledge an external change in the desktop watcher.
    Ok(fs::metadata(directory.join("todos.json")).and_then(|meta| meta.modified()).ok())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};
    fn fixture() -> PathBuf {
        let path = std::env::temp_dir().join(format!("float-task-cas-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(&path).unwrap();
        path
    }
    #[test]
    fn stale_snapshot_cannot_overwrite_another_writers_update() {
        let root = fixture(); let directory = root.join("data");
        save(&root, &directory, "first", "first view", Some(None)).unwrap();
        save(&root, &directory, "MCP edit", "MCP view", None).unwrap();
        assert_eq!(save(&root, &directory, "stale edit", "stale view", Some(Some("first"))), Err("data_conflict".into()));
        assert_eq!(fs::read_to_string(directory.join("todos.json")).unwrap(), "MCP edit");
        assert_eq!(fs::read_to_string(directory.join("待办.txt")).unwrap(), "MCP view");
        save(&root, &directory, "merged", "merged view", Some(Some("MCP edit"))).unwrap();
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn lock_contention_and_icloud_placeholders_never_write_data() {
        let root = fixture(); let directory = root.join("data");
        let lock = crate::protocol_lock::acquire_tasks(&root).unwrap();
        assert_eq!(save(&root, &directory, "new", "view", Some(None)), Err("data_busy".into()));
        assert!(!directory.exists()); drop(lock);
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join(".todos.json.icloud"), "cloud").unwrap();
        assert_eq!(save(&root, &directory, "new", "view", Some(None)), Err("file_not_ready".into()));
        assert!(!directory.join("todos.json").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
