use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use tauri::AppHandle;

extern "C" {
    fn todoball_desktop_notifications_initialize(identifier: *const c_char) -> *mut c_char;
    fn todoball_desktop_notifications_send(
        identifier: *const c_char,
        request: *const c_char,
    ) -> *mut c_char;
    fn todoball_desktop_notifications_free(value: *mut c_char);
}

fn identifier(app: &AppHandle) -> Result<CString, String> {
    CString::new(app.config().identifier.as_str())
        .map_err(|_| "notification_bundle_identity_mismatch".into())
}

fn native_result(pointer: *mut c_char) -> Result<(), String> {
    if pointer.is_null() {
        return Err("notification_native_error".into());
    }
    let bytes = unsafe { CStr::from_ptr(pointer).to_bytes().to_vec() };
    unsafe { todoball_desktop_notifications_free(pointer) };
    let value: serde_json::Value =
        serde_json::from_slice(&bytes).map_err(|_| "notification_native_error")?;
    if let Some(error) = value.get("error").and_then(serde_json::Value::as_str) {
        // Preserve the OS error code without logging the user's task content or
        // localized NSError descriptions, which can contain notification data.
        if let Some(code) = value.get("nativeCode").and_then(serde_json::Value::as_i64) {
            return Err(format!("{error}:{code}"));
        }
        return Err(error.to_owned());
    }
    if value.get("ok").and_then(serde_json::Value::as_bool) == Some(true) {
        Ok(())
    } else {
        Err("notification_native_error".into())
    }
}

/// Install the foreground delegate from Tauri setup on the main thread.
pub fn initialize(app: &AppHandle) -> Result<(), String> {
    let identifier = identifier(app)?;
    native_result(unsafe { todoball_desktop_notifications_initialize(identifier.as_ptr()) })
}

/// Call only from a background worker: waits at most five seconds for the OS
/// acceptance callback. A timeout means the acceptance result is unknown.
pub fn send(app: &AppHandle, id: &str, title: &str, body: &str) -> Result<(), String> {
    let identifier = identifier(app)?;
    let request = CString::new(
        serde_json::json!({"id": id, "title": title, "body": body}).to_string(),
    )
    .map_err(|_| "notification_invalid_request")?;
    native_result(unsafe {
        todoball_desktop_notifications_send(identifier.as_ptr(), request.as_ptr())
    })
}
