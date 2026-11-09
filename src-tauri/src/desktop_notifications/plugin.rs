use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;

pub fn initialize(_app: &AppHandle) -> Result<(), String> {
    Ok(())
}

pub fn send(app: &AppHandle, _id: &str, title: &str, body: &str) -> Result<(), String> {
    // Preserve other platforms' existing behavior. This reports plugin handoff,
    // and does not claim a banner was visible or the OS delivered the message.
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .sound("default")
        .show()
        .map_err(|_| "notification_handoff_failed".into())
}
