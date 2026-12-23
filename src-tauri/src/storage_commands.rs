//! The main window chooses the source and drains verified items. The capture
//! window may only submit one new item during its authorized write session.
use super::Storage;
#[cfg(target_os = "macos")]
use super::storage_source as source;
use serde_json::Value;
use tauri::AppHandle;
#[cfg(target_os = "macos")]
use tauri::Manager;

#[tauri::command]
pub async fn storage_source_status(app: AppHandle) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let selected = Storage::configured(&app);
        if matches!(&selected, Err(reason) if reason == "storage_not_ready") {
            return Err("storage_not_ready".into());
        }
        #[cfg(target_os = "macos")]
        {
            let home = app.path().home_dir().map_err(|_| source::UNAVAILABLE)?;
            let custom = std::env::var_os("TODOBALL_DIR").is_some();
            let Ok(storage) = selected else {
                return Ok(if !custom && source::needs_choice(&home) { "choose" } else { "unavailable" }.into());
            };
            match source::check(&home, &storage.dir) {
                Err(reason) if reason == source::OFFLINE => return Ok("offline".into()),
                Err(_) => return Ok("unavailable".into()),
                Ok(()) if custom => return Ok("custom".into()),
                _ => {}
            }
        }
        Ok(match selected {
            Ok(s) if s.icloud => "icloud",
            Ok(_) => "local",
            Err(_) => "unavailable",
        }.into())
    }).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn choose_storage_source(app: AppHandle, source: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || {
        let home = app.path().home_dir().map_err(|_| source::UNAVAILABLE)?;
        if std::env::var_os("TODOBALL_DIR").is_some()
            || !matches!(Storage::configured(&app), Err(reason) if reason == source::UNAVAILABLE)
            || !source::needs_choice(&home) {
            return Err(source::UNAVAILABLE.into());
        }
        source::choose(&home, &source)
    }).await.map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    { let _ = (app, source); Err("data_directory_unavailable".into()) }
}

#[tauri::command]
pub async fn save_pending_capture(window: tauri::WebviewWindow, item: Value) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let app = window.app_handle().clone();
        let caller = window.label().to_owned();
        tauri::async_runtime::spawn_blocking(move || {
            let storage = Storage::configured(&app)?;
            crate::capture::with_task_write(&app, &caller, || {
                source::save_pending(&storage.home, &storage.dir, &item)
            })
        }).await.map_err(|e| e.to_string())?
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = (window, item); Err("data_directory_unavailable".into()) }
}

#[tauri::command]
pub async fn read_pending_captures(app: AppHandle) -> Result<Vec<Value>, String> {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || {
        let storage = Storage::configured(&app)?;
        let mut batch = storage.pending.try_lock().map_err(|_| "data_busy")?;
        batch.begin(&storage.home, &storage.dir)
    }).await.map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    { let _ = app; Ok(Vec::new()) }
}

#[tauri::command]
pub async fn ack_pending_capture(app: AppHandle, item: Value, expected: String, view: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return tauri::async_runtime::spawn_blocking(move || {
        let storage = Storage::configured(&app)?;
        let mut batch = storage.pending.try_lock().map_err(|_| "data_busy")?;
        batch.commit(&storage.home, &storage.dir, &item, &expected, &view)
    }).await.map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    { let _ = (app, item, expected, view); Err("data_directory_unavailable".into()) }
}
