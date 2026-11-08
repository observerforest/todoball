//! Prepare the bundled, signed capture workflow without replacing existing files.
//! Automatic setup writes only to the app's iCloud directory; local-only users
//! can explicitly save a copy to Downloads. No task data is embedded.
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct PreparedShortcut { path: Option<String>, icloud: bool }

fn workflow(language: &str) -> (&'static str, &'static [u8]) {
    if language == "en" {
        ("Float Todo Capture.shortcut", include_bytes!("../../src/phone/shortcuts/FloatTodo-Capture-en.shortcut"))
    } else {
        ("浮签记一条.shortcut", include_bytes!("../../src/phone/shortcuts/FloatTodo-Capture-zh.shortcut"))
    }
}

fn install_once(directory: &Path, language: &str) -> Result<PathBuf, String> {
    let (name, bytes) = workflow(language);
    fs::create_dir_all(directory).map_err(|_| "shortcut_prepare_failed")?;
    let path = directory.join(name);
    match OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(mut file) => {
            // A failed/partial write is not reported as ready. A later attempt
            // verifies the exact bundled bytes rather than trusting existence.
            file.write_all(bytes).and_then(|_| file.sync_all()).map_err(|_| "shortcut_prepare_failed")?;
        }
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            let metadata = fs::symlink_metadata(&path).map_err(|_| "shortcut_prepare_failed")?;
            if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() != bytes.len() as u64 {
                return Err("shortcut_exists".into());
            }
            if fs::read(&path).map_err(|_| "shortcut_prepare_failed")? != bytes {
                return Err("shortcut_exists".into());
            }
        }
        Err(_) => return Err("shortcut_prepare_failed".into()),
    }
    Ok(path)
}

async fn prepare(directory: Option<PathBuf>, language: String, icloud: bool) -> Result<PreparedShortcut, String> {
    let Some(directory) = directory else { return Ok(PreparedShortcut { path: None, icloud: false }); };
    tauri::async_runtime::spawn_blocking(move || {
        let path = install_once(&directory, &language)?;
        Ok(PreparedShortcut { path: Some(path.to_string_lossy().into_owned()), icloud })
    }).await.map_err(|_| "shortcut_prepare_failed".to_owned())?
}

/// Called automatically after the desktop shell is ready, without asking for
/// Reminders access or installing/running anything on the user's phone.
#[tauri::command]
pub async fn prepare_phone_shortcut(app: AppHandle, language: String) -> Result<PreparedShortcut, String> {
    let directory = {
        let storage = app.state::<crate::storage::Storage>();
        storage.icloud.then(|| storage.dir.join("快捷指令安装"))
    };
    prepare(directory, language, true).await
}

#[tauri::command]
pub async fn export_phone_shortcut(app: AppHandle, language: String) -> Result<PreparedShortcut, String> {
    let directory = app.path().download_dir().map_err(|_| "downloads_unavailable")?.join("Float Todo");
    prepare(Some(directory), language, false).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setup_preserves_existing_files_and_recreates_a_removed_installer() {
        let root = std::env::temp_dir().join(format!("float-todo-shortcut-test-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let path = install_once(&root, "zh").unwrap();
        let before = fs::metadata(&path).unwrap().modified().unwrap();
        assert_eq!(fs::read(&path).unwrap(), workflow("zh").1);
        install_once(&root, "zh").unwrap();
        assert_eq!(fs::metadata(&path).unwrap().modified().unwrap(), before);
        fs::write(&path, b"user-owned content").unwrap();
        assert_eq!(install_once(&root, "zh").unwrap_err(), "shortcut_exists");
        assert_eq!(fs::read(&path).unwrap(), b"user-owned content");
        fs::remove_file(&path).unwrap();
        install_once(&root, "zh").unwrap();
        let english = install_once(&root, "en").unwrap();
        assert_ne!(path, english);
        assert_eq!(fs::read(&english).unwrap(), workflow("en").1);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn no_icloud_directory_means_no_automatic_downloads_write() {
        let result = tauri::async_runtime::block_on(prepare(None, "zh".into(), true)).unwrap();
        assert!(!result.icloud);
        assert!(result.path.is_none());
    }
}
