//! Prepare the bundled, signed capture and reminder workflows without replacing existing files.
//! Automatic setup writes only to the app's iCloud directory; local-only users
//! can explicitly save a copy to Downloads. No task data is embedded.
use serde::Serialize;
use std::path::PathBuf;
use crate::phone_shortcut_install::install_pair;
use tauri::{AppHandle, Manager};

#[derive(Serialize)]
pub struct PreparedShortcut { path: Option<String>, icloud: bool }

fn workflows(language: &str) -> [(&'static str, &'static [u8]); 2] {
    if language == "en" {
        [
            ("TodoBall Capture.shortcut", include_bytes!("../../src/phone/shortcuts/TodoBall-Capture-en.shortcut")),
            ("TodoBall Reminder.shortcut", include_bytes!("../../src/phone/shortcuts/TodoBall-Reminder-en.shortcut")),
        ]
    } else {
        [
            ("TodoBall 速记.shortcut", include_bytes!("../../src/phone/shortcuts/TodoBall-Capture-zh.shortcut")),
            ("TodoBall 速记提醒.shortcut", include_bytes!("../../src/phone/shortcuts/TodoBall-Reminder-zh.shortcut")),
        ]
    }
}

async fn prepare(directory: Option<PathBuf>, language: String, icloud: bool) -> Result<PreparedShortcut, String> {
    let Some(directory) = directory else { return Ok(PreparedShortcut { path: None, icloud: false }); };
    tauri::async_runtime::spawn_blocking(move || {
        let path = install_pair(&directory, &workflows(&language))?;
        Ok(PreparedShortcut { path: Some(path.to_string_lossy().into_owned()), icloud })
    }).await.map_err(|_| "shortcut_prepare_failed".to_owned())?
}

/// Called automatically after the desktop shell is ready, without asking for
/// Reminders access or installing/running anything on the user's phone.
#[tauri::command]
pub async fn prepare_phone_shortcut(app: AppHandle, language: String) -> Result<PreparedShortcut, String> {
    let directory = {
        let storage = app.state::<crate::storage::Storage>();
        storage.icloud.then(|| storage.dir.clone())
    };
    prepare(directory, language, true).await
}

#[tauri::command]
pub async fn export_phone_shortcut(app: AppHandle, language: String) -> Result<PreparedShortcut, String> {
    let directory = app.path().download_dir().map_err(|_| "downloads_unavailable")?.join("TodoBall");
    prepare(Some(directory), language, false).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn localized_install_names_match_the_two_confirmed_shortcuts() {
        assert_eq!(workflows("zh").map(|(name, _)| name), ["TodoBall 速记.shortcut", "TodoBall 速记提醒.shortcut"]);
        assert_eq!(workflows("en").map(|(name, _)| name), ["TodoBall Capture.shortcut", "TodoBall Reminder.shortcut"]);
    }

    #[test]
    fn no_icloud_directory_means_no_automatic_downloads_write() {
        let result = tauri::async_runtime::block_on(prepare(None, "zh".into(), true)).unwrap();
        assert!(!result.icloud);
        assert!(result.path.is_none());
    }
}
