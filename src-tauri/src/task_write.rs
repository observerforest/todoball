//! Compare and save a desktop snapshot while holding the same task lock as MCP.
use std::fs;
use std::path::Path;
#[cfg(any(test, not(target_os = "macos")))]
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;

pub(super) fn read_current(directory: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(directory.join("todos.json")) {
        Ok(raw) => Ok(Some(raw)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if directory.join(".todos.json.icloud").exists() { return Err("file_not_ready".into()); }
            Ok(None)
        }
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(target_os = "macos")]
fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    use std::io::Write;
    let parent = path.parent().ok_or("invalid data path")?;
    let mut next = tempfile::NamedTempFile::new_in(parent).map_err(|error| error.to_string())?;
    next.write_all(content.as_bytes()).and_then(|_| next.as_file().sync_all()).map_err(|error| error.to_string())?;
    next.persist(path).map_err(|error| error.error.to_string())?;
    Ok(())
}

#[cfg(not(target_os = "macos"))]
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
    #[cfg(target_os = "macos")]
    super::storage_source::check(home, directory)?;
    let current = read_current(directory)?;
    if expected.is_some_and(|expected| current.as_deref() != expected) {
        return Err("data_conflict".into());
    }
    #[cfg(target_os = "macos")]
    let cloud = super::storage_source::is_cloud(home, directory);
    #[cfg(not(target_os = "macos"))]
    let cloud = false;
    if !cloud { fs::create_dir_all(directory).map_err(|error| error.to_string())?; }
    #[cfg(target_os = "macos")]
    super::storage_source::check(home, directory)?;
    write_atomic(&directory.join("todos.json"), json)?;
    write_atomic(&directory.join("TodoBall.txt"), view)?;
    // Only remove the former generated view after its replacement exists.
    // A failed cleanup can retry on the next save without failing this task write.
    let _ = fs::remove_file(directory.join("待办.txt"));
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
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!("float-task-cas-{}-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos(), NEXT.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir_all(&path).unwrap();
        path
    }
    #[test]
    fn view_migration_uses_new_name_and_removes_only_the_legacy_view_after_writing() {
        let root = fixture(); let directory = root.join("data");
        let data = r#"{"version":1,"items":[{"id":"a","text":"idea"}]}"#;
        save(&root, &directory, data, "fresh view", None).unwrap();
        assert_eq!(fs::read_to_string(directory.join("TodoBall.txt")).unwrap(), "fresh view");
        assert!(!directory.join("待办.txt").exists());
        fs::write(directory.join("待办.txt.backup"), "keep backup").unwrap();
        fs::write(directory.join("protocol.json"), "keep protocol").unwrap();
        for view in ["first generated view", "second generated view"] {
            fs::write(directory.join("待办.txt"), "view recreated by old app").unwrap();
            save(&root, &directory, data, view, None).unwrap();
            assert_eq!(fs::read_to_string(directory.join("TodoBall.txt")).unwrap(), view);
            assert!(!directory.join("待办.txt").exists());
            assert_eq!(fs::read_to_string(directory.join("todos.json")).unwrap(), data);
            assert_eq!(fs::read_to_string(directory.join("待办.txt.backup")).unwrap(), "keep backup");
            assert_eq!(fs::read_to_string(directory.join("protocol.json")).unwrap(), "keep protocol");
        }
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn view_migration_keeps_legacy_view_if_new_view_cannot_be_written() {
        let root = fixture(); let directory = root.join("data");
        fs::create_dir_all(directory.join("TodoBall.txt")).unwrap();
        fs::write(directory.join("待办.txt"), "keep legacy view").unwrap();
        assert!(save(&root, &directory, "{}", "new view", None).is_err());
        assert_eq!(fs::read_to_string(directory.join("待办.txt")).unwrap(), "keep legacy view");
        assert_eq!(fs::read_to_string(directory.join("todos.json")).unwrap(), "{}");
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn stale_snapshot_cannot_overwrite_another_writers_update() {
        let root = fixture(); let directory = root.join("data");
        save(&root, &directory, "first", "first view", Some(None)).unwrap();
        save(&root, &directory, "MCP edit", "MCP view", None).unwrap();
        assert_eq!(save(&root, &directory, "stale edit", "stale view", Some(Some("first"))), Err("data_conflict".into()));
        assert_eq!(fs::read_to_string(directory.join("todos.json")).unwrap(), "MCP edit");
        assert_eq!(fs::read_to_string(directory.join("TodoBall.txt")).unwrap(), "MCP view");
        save(&root, &directory, "merged", "merged view", Some(Some("MCP edit"))).unwrap();
        fs::remove_dir_all(root).unwrap();
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn loss_of_cloud_root_during_save_cannot_create_a_second_store() {
        let home = fixture();
        let cloud = home.join(super::super::storage_source::CLOUD);
        assert_eq!(save(&home, &cloud, "new", "new", Some(None)), Err("cloud_offline".into()));
        assert!(!cloud.exists());
        fs::remove_dir_all(home).unwrap();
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
