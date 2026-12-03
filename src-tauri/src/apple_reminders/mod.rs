//! Optional, explicitly connected one-way mirror into an Apple Reminders list.
//! Every native call and local setting write shares one gate. Only committed
//! task files are read; this module never writes TodoBall task data.

#[cfg(any(target_os = "macos", test))]
mod model;

use serde_json::{json, Value};
#[cfg(target_os = "macos")]
use std::sync::Mutex;
use tauri::AppHandle;

#[derive(Default)]
pub struct AppleRemindersState {
    #[cfg(target_os = "macos")]
    gate: Mutex<()>,
}

#[cfg(not(target_os = "macos"))]
fn unsupported() -> Value {
    json!({"supported":false,"authorization":"unsupported","enabled":false,"calendarId":null,
        "calendarTitle":null,"sourceTitle":null,"calendars":[],"sources":[],"managedIds":[],
        "managedReminders":[],"pendingIds":[],"lastSyncedAt":null,"error":null})
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use super::model::{parse_tasks, Config, MirrorItem};
    use std::collections::BTreeSet;
    use std::ffi::{CStr, CString};
    use std::fs;
    use std::os::raw::c_char;
    use std::os::fd::AsRawFd;
    use std::os::unix::ffi::OsStrExt;
    use std::path::{Path, PathBuf};
    use std::time::{SystemTime, UNIX_EPOCH};
    use tauri::Manager;

    extern "C" {
        fn todoball_reminders_call(request_json: *const c_char) -> *mut c_char;
        fn todoball_reminders_free(value: *mut c_char);
        fn flock(fd: i32, operation: i32) -> i32;
    }

    fn native(request: Value) -> Result<Value, String> {
        let request = CString::new(request.to_string()).map_err(|_| "invalid_request")?;
        let pointer = unsafe { todoball_reminders_call(request.as_ptr()) };
        if pointer.is_null() { return Err("native_error".into()); }
        let data = unsafe { CStr::from_ptr(pointer).to_bytes().to_vec() };
        unsafe { todoball_reminders_free(pointer); }
        serde_json::from_slice(&data).map_err(|_| "native_error".into())
    }

    fn store_scope(directory: &Path) -> (String, String) {
        let bytes = directory.as_os_str().as_bytes();
        // Stable FNV-1a namespacing, with the full byte identity checked below;
        // the hash is never used as an authorization or collision guarantee.
        let hash = bytes.iter().fold(0xcbf29ce484222325_u64, |hash, byte| (hash ^ u64::from(*byte)).wrapping_mul(0x100000001b3));
        let identity: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
        (format!("apple-reminders-{hash:016x}.json"), identity)
    }

    fn path(app: &AppHandle, directory: &Path) -> Result<(PathBuf, String), String> {
        let (name, identity) = store_scope(directory);
        let path = app.path().app_local_data_dir().map_err(|_| "settings_unavailable")?.join(name);
        Ok((path, identity))
    }

    fn load(path: &Path, identity: &str) -> Result<Config, String> {
        match fs::read(path) {
            Ok(bytes) => {
                let config: Config = serde_json::from_slice(&bytes).map_err(|_| "invalid_sync_settings")?;
                config.validate()?;
                if config.store_identity != identity { return Err("settings_store_mismatch".into()); }
                Ok(config)
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                let mut config = Config::fresh(); config.store_identity = identity.to_owned(); Ok(config)
            }
            Err(_) => Err("settings_unavailable".into()),
        }
    }

    fn save(path: &Path, config: &Config) -> Result<(), String> {
        let parent = path.parent().ok_or("settings_unavailable")?;
        fs::create_dir_all(parent).map_err(|_| "settings_write_failed")?;
        let name = path.file_name().and_then(|name| name.to_str()).ok_or("settings_unavailable")?;
        let temporary = path.with_file_name(format!(".{name}.tmp"));
        let bytes = serde_json::to_vec(config).map_err(|_| "settings_write_failed")?;
        fs::write(&temporary, bytes).map_err(|_| "settings_write_failed")?;
        fs::rename(&temporary, path).map_err(|_| "settings_write_failed".into())
    }

    /// The in-process gate also needs an advisory file lock: an old installed
    /// copy and a newly launched copy can otherwise both create the same alarm.
    /// Closing the descriptor releases flock even after a crash.
    fn process_lock(path: &Path) -> Result<fs::File, String> {
        let parent = path.parent().ok_or("settings_unavailable")?;
        fs::create_dir_all(parent).map_err(|_| "settings_unavailable")?;
        let file = fs::OpenOptions::new().read(true).write(true).create(true)
            .open(parent.join("apple-reminders.lock")).map_err(|_| "settings_unavailable")?;
        const LOCK_EX: i32 = 2;
        const LOCK_NB: i32 = 4;
        if unsafe { flock(file.as_raw_fd(), LOCK_EX | LOCK_NB) } != 0 { return Err("sync_busy".into()); }
        Ok(file)
    }

    fn status(config: &Config, native_status: Value) -> Value {
        let mut native_status = if native_status.is_object() { native_status } else { json!({"error":"native_error"}) };
        if !native_status["authorization"].is_string() { native_status["authorization"] = json!("unavailable"); }
        for key in ["calendars", "sources"] {
            if !native_status[key].is_array() { native_status[key] = json!([]); }
        }
        let authorized = native_status["authorization"] == "authorized";
        let selected = native_status["calendars"].as_array().and_then(|calendars| calendars.iter()
            .find(|calendar| calendar["id"].as_str() == config.calendar_id.as_deref()));
        let mut managed = Vec::new();
        if authorized && selected.is_some() {
            for id in &config.managed_ids {
                if let Some(item) = config.applied.get(id).and_then(|signature| serde_json::from_str::<MirrorItem>(signature).ok()) {
                    if item.active() { managed.push(json!({"id":id,"at":item.remind_at})); }
                }
            }
        }
        let managed_ids: Vec<_> = managed.iter().map(|item| item["id"].clone()).collect();
        let error = if config.enabled && authorized && selected.is_none() { json!("calendar_unavailable") }
            else { native_status.get("error").cloned().unwrap_or(Value::Null) };
        json!({"supported":true,"authorization":native_status["authorization"],"enabled":config.enabled,
            "calendarId":config.calendar_id,"calendarTitle":selected.map(|c| &c["title"]),
            "sourceTitle":selected.map(|c| &c["sourceTitle"]),"calendars":native_status["calendars"],
            "sources":native_status["sources"],"managedIds":managed_ids,"managedReminders":managed,
            "pendingIds":[],"lastSyncedAt":config.last_synced_at,"error":error})
    }

    fn current_status(config: &Config) -> Result<Value, String> {
        Ok(status(config, native(json!({"operation":"status"}))?))
    }

    fn enable(config: &mut Config, calendar_id: String, native_status: &Value) -> Result<(), String> {
        let valid = native_status["calendars"].as_array().is_some_and(|calendars|
            calendars.iter().any(|calendar| calendar["id"] == calendar_id));
        if !valid { return Err("calendar_unavailable".into()); }
        // Changing lists would leave two sets of phone alarms. A connected
        // installation resumes its original list instead of silently migrating.
        if config.calendar_id.as_ref().is_some_and(|old| old != &calendar_id) {
            return Err("calendar_change_requires_cleanup".into());
        }
        config.calendar_id = Some(calendar_id); config.enabled = true; Ok(())
    }

    fn sync(tasks: Option<&str>, config: &mut Config, path: &Path) -> Result<Value, String> {
        let initial = current_status(config)?;
        if !config.enabled || initial["authorization"] != "authorized" || !initial["error"].is_null() {
            return Ok(initial);
        }
        let items = parse_tasks(tasks.ok_or("tasks_unavailable")?)?;
        let mut entries = Vec::with_capacity(items.len());
        for item in &items {
            entries.push(json!({"item":item,"signature":item.signature()?,
                "previousSignature":config.applied.get(&item.id),"previouslyManaged":config.managed_ids.contains(&item.id)}));
        }
        let result = native(json!({"operation":"sync","calendarId":config.calendar_id,"entries":entries}))?;
        if let Some(error) = result["error"].as_str() {
            let mut failed = initial; failed["error"] = json!(error);
            failed["managedIds"] = json!([]); failed["managedReminders"] = json!([]);
            return Ok(failed);
        }
        if let Some(applied) = result["applied"].as_array() {
            for entry in applied {
                let id = entry["id"].as_str().ok_or("native_error")?;
                let signature = entry["signature"].as_str().ok_or("native_error")?;
                config.applied.insert(id.to_owned(), signature.to_owned());
            }
        }
        let managed = result["managedReminders"].as_array().ok_or("native_error")?;
        config.managed_ids = managed.iter().filter_map(|entry| entry["id"].as_str().map(str::to_owned)).collect::<BTreeSet<_>>();
        let pending = result["pendingIds"].as_array().ok_or("native_error")?;
        let errors = result["errors"].as_array().ok_or("native_error")?;
        if pending.is_empty() && errors.is_empty() {
            config.last_synced_at = Some(SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| "clock_unavailable")?.as_millis() as i64);
        }
        save(path, config)?;
        let mut output = current_status(config)?;
        output["pendingIds"] = json!(pending);
        output["error"] = errors.first().and_then(|entry| entry["code"].as_str()).map_or(Value::Null, |code| json!(code));
        // Keep successful IDs on a partial failure. Failed IDs are absent, so
        // their desktop fallback remains active until a later successful sync.
        Ok(output)
    }

    fn sync_with_status(tasks: Option<&str>, config: &mut Config, path: &Path) -> Result<Value, String> {
        match sync(tasks, config, path) {
            Ok(output) => Ok(output),
            Err(error) => {
                let mut output = current_status(config)?;
                output["error"] = json!(error);
                output["managedIds"] = json!([]); output["managedReminders"] = json!([]);
                Ok(output)
            }
        }
    }

    /// Take a supported snapshot under the task lock, then release it before entering EventKit.
    fn with_mirror_tasks<T>(home: &Path, directory: &Path, apply: impl FnOnce(Option<&str>) -> Result<T, String>) -> Result<T, String> {
        if fs::metadata(directory.join(crate::storage::DATA_FILE)).is_ok_and(|meta| meta.len() > 32 * 1024 * 1024) {
            return Err("invalid_tasks".into());
        }
        let snapshot = crate::storage::with_supported_tasks(home, directory, Ok)?;
        apply(snapshot.as_deref())
    }

    pub fn run(app: AppHandle, operation: String, argument: Option<String>) -> Result<Value, String> {
        let state = app.state::<AppleRemindersState>();
        let _guard = state.gate.lock().map_err(|_| "sync_busy")?;
        let directory = fs::canonicalize(&crate::storage::Storage::required(&app)?.dir).map_err(|_| "tasks_unavailable")?;
        let (settings_path, identity) = path(&app, &directory)?;
        let _process_guard = process_lock(&settings_path)?;
        let mut config = load(&settings_path, &identity)?;
        let uses_tasks = matches!(operation.as_str(), "enable" | "createList") || operation == "sync" && config.enabled;
        let act = |tasks: Option<&str>| match operation.as_str() {
            "status" => current_status(&config),
            "connect" => Ok(status(&config, native(json!({"operation":"connect"}))?)),
            "pause" => { config.enabled = false; save(&settings_path, &config)?; current_status(&config) }
            "enable" => {
                let native_status = native(json!({"operation":"status"}))?;
                enable(&mut config, argument.ok_or("calendar_unavailable")?, &native_status)?;
                save(&settings_path, &config)?; sync_with_status(tasks, &mut config, &settings_path)
            }
            "createList" => {
                // Reconnection is safe; a different list needs an explicit
                // cleanup flow rather than creating duplicate active alarms.
                if config.calendar_id.is_some() { return Err("calendar_change_requires_cleanup".into()); }
                let result = native(json!({"operation":"createList","sourceId":argument.ok_or("source_unavailable")?}))?;
                if let Some(error) = result["error"].as_str() { return Err(error.to_owned()); }
                let id = result["createdCalendarId"].as_str().ok_or("calendar_create_failed")?.to_owned();
                enable(&mut config, id, &result)?; save(&settings_path, &config)?;
                sync_with_status(tasks, &mut config, &settings_path)
            }
            "sync" => sync_with_status(tasks, &mut config, &settings_path),
            _ => Err("invalid_operation".into()),
        };
        if uses_tasks {
            let home = app.path().home_dir().map_err(|err| err.to_string())?;
            with_mirror_tasks(&home, &directory, act)
        } else { act(None) }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn newer_store_never_dispatches_an_eventkit_operation() {
            let home = std::env::temp_dir().join(format!("todoball-future-mirror-{}", std::process::id()));
            fs::create_dir(&home).unwrap();
            let future = br#"{"version":2,"records":null}"#;
            fs::write(home.join(crate::storage::DATA_FILE), future).unwrap();
            let result: Result<(), String> = with_mirror_tasks(&home, &home, |_| panic!("no EventKit request may run"));
            assert_eq!(result, Err("task_schema_newer".into()));
            assert_eq!(fs::read(home.join(crate::storage::DATA_FILE)).unwrap(), future);
            fs::write(home.join(crate::storage::DATA_FILE), br#"{"version":1,"items":[]}"#).unwrap();
            with_mirror_tasks(&home, &home, |snapshot| {
                assert!(snapshot.is_some());
                let _concurrent_write = crate::protocol_lock::acquire_tasks(&home)?;
                Ok(())
            }).unwrap();
            fs::remove_dir_all(home).unwrap();
        }

        #[test]
        fn another_task_store_requires_its_own_explicit_connection() {
            let parent = std::env::temp_dir().join(format!("todoball-store-scope-test-{}-{}", std::process::id(),
                SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
            fs::create_dir(&parent).unwrap();
            let (name_a, identity_a) = store_scope(Path::new("/synthetic/real-tasks"));
            let (name_b, identity_b) = store_scope(Path::new("/synthetic/test-tasks"));
            assert_ne!(name_a, name_b);
            let mut original = Config::fresh(); original.store_identity = identity_a.clone();
            original.enabled = true; original.calendar_id = Some("synthetic-selected-calendar".into());
            save(&parent.join(&name_a), &original).unwrap();
            assert!(load(&parent.join(&name_a), &identity_a).unwrap().enabled);
            assert!(!load(&parent.join(&name_b), &identity_b).unwrap().enabled);
            // A forced filename collision/moved config still cannot inherit access.
            assert_eq!(load(&parent.join(&name_a), &identity_b).err().as_deref(), Some("settings_store_mismatch"));
            fs::remove_dir_all(parent).unwrap();
        }
    }
}

async fn execute(app: AppHandle, operation: &str, argument: Option<String>) -> Result<Value, String> {
    #[cfg(target_os = "macos")]
    {
        let operation = operation.to_owned();
        tauri::async_runtime::spawn_blocking(move || mac::run(app, operation, argument))
            .await.map_err(|_| "native_error".to_owned())?
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = (app, operation, argument); Ok(unsupported()) }
}

#[tauri::command]
pub async fn apple_reminders_status(app: AppHandle) -> Result<Value, String> { execute(app, "status", None).await }
#[tauri::command]
pub async fn apple_reminders_connect(app: AppHandle) -> Result<Value, String> { execute(app, "connect", None).await }
#[tauri::command]
pub async fn apple_reminders_enable(app: AppHandle, calendar_id: String) -> Result<Value, String> { execute(app, "enable", Some(calendar_id)).await }
#[tauri::command]
pub async fn apple_reminders_create_list(app: AppHandle, source_id: String) -> Result<Value, String> { execute(app, "createList", Some(source_id)).await }
#[tauri::command]
pub async fn apple_reminders_pause(app: AppHandle) -> Result<Value, String> { execute(app, "pause", None).await }
#[tauri::command]
pub async fn apple_reminders_sync(app: AppHandle) -> Result<Value, String> { execute(app, "sync", None).await }
