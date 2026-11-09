//! Read the operating system's actual notification settings. Permission requests
//! and opening Settings are separate commands, invoked only by explicit UI actions.

mod model;
pub use model::NotificationStatus;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
use macos as platform;
#[cfg(target_os = "windows")]
mod windows;
#[cfg(target_os = "windows")]
use windows as platform;
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod unsupported;
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
use unsupported as platform;

use tauri::AppHandle;

#[tauri::command]
pub async fn desktop_notification_status(app: AppHandle) -> Result<NotificationStatus, String> {
    tauri::async_runtime::spawn_blocking(move || platform::status(&app))
        .await
        .map_err(|_| "notification_worker_failed".to_owned())?
}

#[tauri::command]
pub async fn request_desktop_notification_permission(
    app: AppHandle,
) -> Result<NotificationStatus, String> {
    tauri::async_runtime::spawn_blocking(move || platform::request_permission(&app))
        .await
        .map_err(|_| "notification_worker_failed".to_owned())?
}

#[tauri::command]
pub async fn open_desktop_notification_settings(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || platform::open_settings(&app))
        .await
        .map_err(|_| "notification_worker_failed".to_owned())?
}
