//! Main-window commands. Keep OS queries and registration off the UI thread.
use crate::launch_at_login;

#[tauri::command]
pub(crate) async fn launch_at_login_status() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(launch_at_login::launch_at_login_status)
        .await.map_err(|_| "unavailable".to_owned())?
}

#[tauri::command]
pub(crate) async fn set_launch_at_login(enabled: bool) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || launch_at_login::set_launch_at_login(enabled))
        .await.map_err(|_| "unavailable".to_owned())?
}
