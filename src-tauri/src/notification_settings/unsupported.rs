use super::model::{Authorization, NotificationStatus, Platform};
use tauri::AppHandle;

pub fn status(_app: &AppHandle) -> Result<NotificationStatus, String> {
    Ok(NotificationStatus {
        authorization: Authorization::Unsupported,
        alerts: None,
        sound: None,
        can_open_settings: false,
        platform: Platform::Other,
    })
}

pub fn request_permission(app: &AppHandle) -> Result<NotificationStatus, String> {
    status(app)
}

pub fn open_settings(_app: &AppHandle) -> Result<(), String> {
    Err("notification_settings_unsupported".into())
}
