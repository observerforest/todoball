use super::NotificationStatus;
use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use tauri::AppHandle;

extern "C" {
    fn todoball_notification_settings(identifier: *const c_char, request: bool) -> *mut c_char;
    fn todoball_notification_settings_free(value: *mut c_char);
}

fn read(app: &AppHandle, request: bool) -> Result<NotificationStatus, String> {
    let identifier = CString::new(app.config().identifier.as_str())
        .map_err(|_| "notification_bundle_identity_mismatch")?;
    let pointer = unsafe { todoball_notification_settings(identifier.as_ptr(), request) };
    if pointer.is_null() {
        return Err("notification_native_error".into());
    }
    let bytes = unsafe { CStr::from_ptr(pointer).to_bytes().to_vec() };
    unsafe { todoball_notification_settings_free(pointer) };
    let value: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| "notification_native_error")?;
    if let Some(error) = value.get("error").and_then(serde_json::Value::as_str) {
        return Err(error.to_owned());
    }
    serde_json::from_value(value).map_err(|_| "notification_native_error".into())
}

pub fn status(app: &AppHandle) -> Result<NotificationStatus, String> {
    read(app, false)
}

pub fn request_permission(app: &AppHandle) -> Result<NotificationStatus, String> {
    read(app, true)
}

pub fn open_settings(_app: &AppHandle) -> Result<(), String> {
    // A fixed Notifications pane, with no caller-controlled URL or shell input.
    let status = std::process::Command::new("/usr/bin/open")
        .arg("x-apple.systempreferences:com.apple.preference.notifications")
        .status()
        .map_err(|_| "notification_settings_open_failed")?;
    if status.success() {
        Ok(())
    } else {
        Err("notification_settings_open_failed".into())
    }
}
