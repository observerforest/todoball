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

/// Returns None if the file doesn't exist (yet).
#[tauri::command]
pub fn read_text(window: tauri::WebviewWindow, storage: tauri::State<Storage>, name: String) -> Result<Option<String>, String> {
    if !crate::capture::access::read_allowed(window.label(), &name) { return Err("capture_file_not_allowed".into()); }
    let path = storage.path(&name)?;
    read_file(&path, |_target| {
        #[cfg(target_os = "macos")]
        storage.downloads.request(_target, Path::new("/usr/bin/brctl"));
    })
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
pub fn write_data(app: AppHandle, storage: tauri::State<Storage>, json: String, view: String) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|error| error.to_string())?;
    let modified = task_write::save(&home, &storage.dir, &json, &view, None)?;
    storage.mark_seen_at(DATA_FILE, modified);
    Ok(())
}

/// Reject a stale UI snapshot instead of overwriting changes made by another writer.
#[tauri::command]
pub fn write_data_if_unchanged(
    app: AppHandle,
    window: tauri::WebviewWindow,
    storage: tauri::State<Storage>,
    json: String,
    view: String,
    expected: Option<String>,
) -> Result<(), String> {
    crate::capture::with_task_write(&app, window.label(), || {
        let home = app.path().home_dir().map_err(|error| error.to_string())?;
        let modified = task_write::save(&home, &storage.dir, &json, &view, Some(expected.as_deref()))?;
        storage.mark_seen_at(DATA_FILE, modified);
        Ok(())
    })
}

/// Remove the lines that were just imported from inbox.txt, keeping anything the
/// phone appended in the meantime.
#[tauri::command]
pub fn consume_inbox(storage: tauri::State<Storage>, processed: String) -> Result<(), String> {
    let path = storage.dir.join(INBOX_FILE);
    let current = fs::read_to_string(&path).unwrap_or_default();
    let rest = match current.strip_prefix(processed.as_str()) {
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
    write_atomic(&path, rest.trim_start_matches(['\n', '\r'])).map_err(|e| e.to_string())?;
    storage.mark_seen(INBOX_FILE);
    Ok(())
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
            }
        }
    });
}
