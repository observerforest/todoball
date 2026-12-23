//! Prepare signed capture and reminder installers. Only the original Mac
//! iCloud location can receive updates to a recognized release.
//! Automatic setup writes only to the app's iCloud directory; local-only users
//! can explicitly save a copy to Downloads. No task data is embedded.
use serde::Serialize;
use std::path::PathBuf;
use crate::phone_shortcut_install::install_pair;
#[cfg(target_os = "macos")]
use crate::phone_shortcut_install::install_icloud_pair;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct PreparedShortcut { path: Option<String>, icloud: bool, updated: bool }

fn workflows(language: &str) -> [(&'static str, &'static [u8]); 2] {
    if language == "en" {
        [
            ("TodoBall Capture.shortcut", include_bytes!("../../src/phone/shortcuts/TodoBall-Capture-en.shortcut")),
            ("TodoBall Reminder.shortcut", include_bytes!("../../src/phone/shortcuts/TodoBall-Reminder-en.shortcut")),
        ]
    } else {
        [
            ("TodoBall速记.shortcut", include_bytes!("../../src/phone/shortcuts/TodoBall-Capture-zh.shortcut")),
            ("TodoBall速记提醒.shortcut", include_bytes!("../../src/phone/shortcuts/TodoBall-Reminder-zh.shortcut")),
        ]
    }
}

async fn prepare(directory: Option<PathBuf>, language: String, cloud: Option<AppHandle>) -> Result<PreparedShortcut, String> {
    let Some(directory) = directory else {
        return Ok(PreparedShortcut { path: None, icloud: false, updated: false });
    };
    tauri::async_runtime::spawn_blocking(move || {
        let pair = workflows(&language);
        let icloud = cloud.is_some();
        #[cfg(target_os = "macos")]
        let (path, updated) = if let Some(app) = cloud {
            let home = app.path().home_dir().map_err(|_| "shortcut_prepare_failed")?;
            install_icloud_pair(&home, &directory, &pair)?
        } else {
            (install_pair(&directory, &pair)?, false)
        };
        #[cfg(not(target_os = "macos"))]
        let (path, updated) = (install_pair(&directory, &pair)?, false);
        Ok(PreparedShortcut { path: Some(path.to_string_lossy().into_owned()), icloud, updated })
    }).await.map_err(|_| "shortcut_prepare_failed".to_owned())?
}

/// Called automatically after the desktop shell is ready, without asking for
/// Reminders access or installing/running anything on the user's phone.
#[tauri::command]
pub async fn prepare_phone_shortcut(app: AppHandle, language: String) -> Result<PreparedShortcut, String> {
    let directory = {
        let storage = crate::storage::Storage::required(&app)?;
        storage.icloud.then(|| storage.dir.clone())
    };
    prepare(directory, language, Some(app)).await
}

#[tauri::command]
pub async fn export_phone_shortcut(app: AppHandle, language: String) -> Result<PreparedShortcut, String> {
    let directory = app.path().download_dir().map_err(|_| "downloads_unavailable")?.join("TodoBall");
    prepare(Some(directory), language, None).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn localized_install_names_match_the_two_confirmed_shortcuts() {
        assert_eq!(workflows("zh").map(|(name, _)| name), ["TodoBall速记.shortcut", "TodoBall速记提醒.shortcut"]);
        assert_eq!(workflows("en").map(|(name, _)| name), ["TodoBall Capture.shortcut", "TodoBall Reminder.shortcut"]);
    }

    #[test]
    fn no_icloud_directory_means_no_automatic_downloads_write() {
        let result = tauri::async_runtime::block_on(prepare(None, "zh".into(), None)).unwrap();
        assert!(!result.icloud);
        assert!(result.path.is_none());
        assert!(!result.updated);
    }
}
