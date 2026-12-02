//! Data files live in one folder, synced by iCloud:
//!
//!   todos.json  – all items (also read/written by the MCP server)
//!   inbox.txt   – lines appended by the “记入待办球” Shortcut on the phone
//!   TodoBall.txt – plain-text list, read by the phone view
//!
//! The folder is inside iCloud Drive's “Shortcuts” folder, because Shortcuts can only
//! read/write files by path in there.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
#[cfg(target_os = "macos")]
#[path = "storage_download.rs"]
mod storage_download;
#[path = "task_write.rs"]
mod task_write;
fn save_tasks(home: &Path, directory: &Path, json: &str, view: &str, expected: Option<Option<&str>>) -> Result<Option<SystemTime>, String> {
    let current = task_write::read_current(directory)?;
    let json = crate::task_schema::prepare_save(current.as_deref(), json)?;
    if expected.is_some_and(|raw| raw != current.as_deref()) { return Err("data_conflict".into()); }
    // Even the legacy command commits only against the exact bytes whose version/extensions we checked.
    let result = task_write::save(home, directory, &json, view, Some(current.as_deref()));
    if result.as_ref().err().is_some_and(|err| err == "data_conflict") {
        if let Some(latest) = task_write::read_current(directory)? { crate::task_schema::check_version(&latest)?; }
    }
    result
}

/// Hold the same lock as both MCPs until the caller has finished consuming an original.
pub(crate) fn with_supported_tasks<T>(home: &Path, directory: &Path, action: impl FnOnce(Option<String>) -> Result<T, String>) -> Result<T, String> {
    let _lock = crate::protocol_lock::acquire_tasks(home)?;
    let current = task_write::read_current(directory)?;
    if let Some(raw) = &current { crate::task_schema::check_version(raw)?; }
    action(current)
}


pub const DATA_FILE: &str = "todos.json";
pub const INBOX_FILE: &str = "inbox.txt";
pub const VIEW_FILE: &str = "TodoBall.txt";
const WATCHED: [&str; 3] = [DATA_FILE, INBOX_FILE, crate::protocol::FILE];

pub struct Storage {
    pub dir: PathBuf,
    pub icloud: bool,
    #[cfg(target_os = "macos")]
    downloads: storage_download::Downloads,
    /// Last modification time seen for each watched file, so we only report real changes.
    seen: Mutex<HashMap<&'static str, Option<SystemTime>>>,
}

#[derive(Serialize)]
pub struct StorageInfo {
    dir: String,
    icloud: bool,
    #[serde(rename = "mcpReconnectNotice")]
    mcp_reconnect_notice: Option<crate::reconnect_notice::Notice>,
}

fn icloud_candidates(home: &Path) -> Vec<PathBuf> {
    if cfg!(target_os = "macos") {
        vec![home.join("Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents")]
    } else if cfg!(target_os = "windows") {
        // iCloud for Windows; folder naming varies between versions.
        vec![
            home.join("iCloudDrive/iCloud~is~workflow~my~workflows"),
            home.join("iCloudDrive/Shortcuts"),
        ]
    } else {
        vec![]
    }
}

impl Storage {
    pub fn init(app: &AppHandle) -> Self {
        let (dir, icloud) = if let Ok(custom) = std::env::var("TODOBALL_DIR") {
            (PathBuf::from(custom), false)
        } else {
            let found = app
                .path()
                .home_dir()
                .ok()
                .and_then(|h| icloud_candidates(&h).into_iter().find(|p| p.is_dir()));
            match found {
                Some(base) => (base.join("TodoBall"), true),
                None => (
                    app.path()
                        .app_data_dir()
                        .unwrap_or_else(|_| std::env::temp_dir())
                        .join("TodoBall"),
                    false,
                ),
            }
        };
        let _ = fs::create_dir_all(&dir);
        let seen = WATCHED.iter().map(|n| (*n, mtime(&dir.join(n)))).collect();
        Storage {
            dir, icloud, seen: Mutex::new(seen),
            #[cfg(target_os = "macos")]
            downloads: storage_download::Downloads::default(),
        }
    }

    fn path(&self, name: &str) -> Result<PathBuf, String> {
        if [DATA_FILE, INBOX_FILE, VIEW_FILE, crate::protocol::FILE].contains(&name) {
            Ok(self.dir.join(name))
        } else {
            Err(format!("unknown file {name}"))
        }
    }

    fn mark_seen(&self, name: &'static str) {
        self.mark_seen_at(name, mtime(&self.dir.join(name)));
    }

    fn mark_seen_at(&self, name: &'static str, modified: Option<SystemTime>) {
        if let Ok(mut s) = self.seen.lock() {
            s.insert(name, modified);
        }
    }
}

fn mtime(p: &Path) -> Option<SystemTime> {
    fs::metadata(p).and_then(|m| m.modified()).ok()
}

/// Write to a temp file first, then rename, so readers never see a half-written file.
fn write_atomic(path: &Path, content: &str) -> std::io::Result<()> {
    let tmp = path.with_file_name(format!(
        ".{}.tmp",
        path.file_name().and_then(|n| n.to_str()).unwrap_or("file")
    ));
    fs::write(&tmp, content)?;
    fs::rename(&tmp, path)
}

#[tauri::command]
pub fn storage_info(app: AppHandle, storage: tauri::State<Storage>) -> StorageInfo {
    #[cfg(target_os = "windows")]
    let mcp_reconnect_notice = app.path().resource_dir().ok()
        .and_then(|root| crate::reconnect_notice::read_notice(&root, &app.package_info().version.to_string()));
    #[cfg(not(target_os = "windows"))]
    let mcp_reconnect_notice = { let _ = app; None };
    StorageInfo { dir: storage.dir.to_string_lossy().into_owned(), icloud: storage.icloud, mcp_reconnect_notice }
}

/// Disk operations can block on a placeholder, locked file or unavailable volume.
/// Keep the native UI thread available for the save deadline and quit choices.
pub(crate) async fn on_worker<T: Send + 'static>(
    app: AppHandle, operation: impl FnOnce(&AppHandle, &Storage) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || operation(&app, &app.state::<Storage>()))
        .await.map_err(|err| err.to_string())?
}

/// Returns None if the file doesn't exist (yet).
#[tauri::command]
pub async fn read_text(window: tauri::WebviewWindow, name: String) -> Result<Option<String>, String> {
    if !crate::capture::access::read_allowed(window.label(), &name) { return Err("capture_file_not_allowed".into()); }
    on_worker(window.app_handle().clone(), move |_, storage| {
        let path = storage.path(&name)?;
        let content = read_file(&path, |_target| {
            #[cfg(target_os = "macos")]
            storage.downloads.request(_target, Path::new("/usr/bin/brctl"));
        })?;
        if name == DATA_FILE {
            if let Some(raw) = &content { crate::task_schema::check_version(raw)?; }
        }
        Ok(content)
    }).await
}

fn read_file(path: &Path, request_download: impl FnOnce(&Path)) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            // iCloud can keep an offloaded file as e.g. ".inbox.txt.icloud".
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            if let Ok(marker) = fs::metadata(path.with_file_name(format!(".{name}.icloud"))) {
                if marker.is_file() {
                    request_download(path);
                }
                return Err("file_not_ready".into());
            }
            Ok(None)
        }
        Err(e) => Err(e.to_string()),
    }
}

/// Save todos.json and the phone-readable list together.
#[tauri::command]
pub async fn write_data(app: AppHandle, json: String, view: String) -> Result<(), String> {
    on_worker(app, move |app, storage| {
        let home = app.path().home_dir().map_err(|error| error.to_string())?;
        let modified = save_tasks(&home, &storage.dir, &json, &view, None)?;
        storage.mark_seen_at(DATA_FILE, modified);
        Ok(())
    }).await
}

/// Reject a stale UI snapshot instead of overwriting changes made by another writer.
#[tauri::command]
pub async fn write_data_if_unchanged(window: tauri::WebviewWindow, json: String, view: String, expected: Option<String>) -> Result<(), String> {
    let caller = window.label().to_owned();
    on_worker(window.app_handle().clone(), move |app, storage| {
        crate::capture::with_task_write(app, &caller, || {
            let home = app.path().home_dir().map_err(|error| error.to_string())?;
            let modified = save_tasks(&home, &storage.dir, &json, &view, Some(expected.as_deref()))?;
            storage.mark_seen_at(DATA_FILE, modified);
            Ok(())
        })
    }).await
}

/// Remove only the lines just imported, retaining concurrent phone additions.
#[tauri::command]
pub async fn consume_inbox(app: AppHandle, processed: String) -> Result<(), String> {
    on_worker(app, move |app, storage| {
        let home = app.path().home_dir().map_err(|err| err.to_string())?;
        consume_saved_lines(&home, &storage.dir, &processed)?;
        storage.mark_seen(INBOX_FILE);
        Ok(())
    }).await
}

fn consume_saved_lines(home: &Path, directory: &Path, processed: &str) -> Result<(), String> {
    with_supported_tasks(home, directory, |snapshot| {
        snapshot.ok_or("tasks_unavailable")?;
        consume_lines(&directory.join(INBOX_FILE), processed)
    })
}

fn consume_lines(path: &Path, processed: &str) -> Result<(), String> {
    let current = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let rest = match current.strip_prefix(processed) {
        Some(r) => r.to_string(),
        // The file was rewritten in between; drop only the lines we imported.
        None => {
            let done: Vec<&str> = processed.lines().collect();
            current
                .lines()
                .filter(|l| !done.contains(l))
                .collect::<Vec<_>>()
                .join("\n")
        }
    };
    write_atomic(path, rest.trim_start_matches(['\n', '\r'])).map_err(|e| e.to_string())
}

/// Every 2 seconds, tell the panel if todos.json (MCP / other computer) or
/// inbox.txt (phone) changed.
pub fn start_watcher(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(2));
        let storage = app.state::<Storage>();
        for name in WATCHED {
            let now = mtime(&storage.dir.join(name));
            let changed = match storage.seen.lock() {
                Ok(mut s) => {
                    let changed = s.get(name).copied().flatten() != now;
                    s.insert(name, now);
                    changed
                }
                Err(_) => false,
            };
            if changed && (now.is_some() || name == crate::protocol::FILE) {
                let _ = app.emit("file-changed", name);
                if name == DATA_FILE { crate::capture::notify_task_change(&app); }
            }
        }
    });
}

#[cfg(test)]
mod schema_tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let dir = std::env::temp_dir().join(format!("todoball-schema-{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
            fs::create_dir(&dir).unwrap();
            Self(dir)
        }
    }
    impl Drop for Fixture { fn drop(&mut self) { fs::remove_dir_all(&self.0).unwrap(); } }

    #[test]
    fn upgrade_after_import_save_keeps_the_original_legacy_lines() {
        let home = Fixture::new();
        let data = home.0.join("data");
        fs::create_dir(&data).unwrap();
        let current = r#"{"version":1,"items":[{"id":"1","text":"saved"}]}"#;
        save_tasks(&home.0, &data, current, "saved", Some(None)).unwrap();
        let inbox = b"saved\r\nappended\r\n";
        fs::write(data.join(INBOX_FILE), inbox).unwrap();
        let future = br#"{"version":2,"rows":null}"#;
        fs::write(data.join(DATA_FILE), future).unwrap();
        assert_eq!(consume_saved_lines(&home.0, &data, "saved"), Err("task_schema_newer".into()));
        assert_eq!(fs::read(data.join(DATA_FILE)).unwrap(), future);
        assert_eq!(fs::read(data.join(INBOX_FILE)).unwrap(), inbox);
    }

    #[test]
    fn newer_store_blocks_both_desktop_writers_and_keeps_views_identical() {
        let home = Fixture::new();
        let directory = home.0.join("data");
        fs::create_dir(&directory).unwrap();
        let future = r#"{ "version":2, "newTaskCollection":{"private":"future body"} }"#;
        let current = r#"{"version":1,"items":[]}"#;
        fs::write(directory.join(DATA_FILE), future).unwrap();
        fs::write(directory.join(VIEW_FILE), "existing view").unwrap();
        for expected in [None, Some(Some(current)), Some(Some(future))] {
            assert_eq!(save_tasks(&home.0, &directory, current, "wrong view", expected), Err("task_schema_newer".into()));
            assert_eq!(fs::read(directory.join(DATA_FILE)).unwrap(), future.as_bytes());
            assert_eq!(fs::read(directory.join(VIEW_FILE)).unwrap(), b"existing view");
        }
    }

    #[test]
    fn native_extension_merge_uses_the_newest_duplicate_and_retains_opaque_rows() {
        let original = r#"{"items":[{"id":"a","text":"first","updatedAt":3,"ext":"newest"},{"id":"a","text":"tie","updatedAt":3,"ext":"tie"},{"id":"a","text":"old","at":2,"ext":"old"}, {"unmodeled":1e400}]}"#;
        let update = r#"{"version":1,"items":[{"id":"a","text":"edited","updatedAt":5}]}"#;
        let saved = crate::task_schema::prepare_save(Some(original), update).unwrap();
        assert!(saved.contains(r#""ext":"newest""#));
        assert!(saved.contains(r#"{"unmodeled":1e400}"#));
    }

    #[test]
    fn both_desktop_writers_keep_opaque_values_when_editing_or_clearing_schedule() {
        let home = Fixture::new();
        let directory = home.0.join("data");
        fs::create_dir(&directory).unwrap();
        let original = r#"{"version":1,"ext":{"n":9007199254740993123456789},"items":[{"id":"a","text":"old","more":[1e400],"schedule":{"start":1,"end":2,"color":"blue","other":{"v":3}}}]}"#;
        for expected in [None, Some(Some(original))] {
            fs::write(directory.join(DATA_FILE), original).unwrap();
            save_tasks(&home.0, &directory, r#"{"version":1,"items":[{"id":"a","text":"edit","schedule":null}]}"#, "edit", expected).unwrap();
            let saved = fs::read_to_string(directory.join(DATA_FILE)).unwrap();
            assert!(saved.contains("9007199254740993123456789"));
            assert!(saved.contains("[1e400]"));
            assert!(saved.contains(r#""schedule":{"other":{"v":3}}"#));
            assert!(!saved.contains(r#""start""#));
        }
    }
}
