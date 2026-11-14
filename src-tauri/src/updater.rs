//! The frontend can request each update step, but cannot select a server, key or package.

mod policy;
mod state;

use serde::Serialize;
use std::{sync::{Mutex, MutexGuard}, time::Duration};
use tauri::{AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};
use state::Session;

#[derive(Default)]
pub struct UpdaterState(Mutex<Session<Update>>);

#[derive(Serialize)]
pub struct UpdateInfo {
    version: String,
    notes: Option<String>,
}

impl UpdaterState {
    fn lock(&self) -> Result<MutexGuard<'_, Session<Update>>, String> {
        self.0.lock().map_err(|_| "updater_state_unavailable".into())
    }
}

/// Check the configured HTTPS manifest once, without downloading or installing.
#[tauri::command]
pub async fn updater_check(app: AppHandle, state: State<'_, UpdaterState>) -> Result<Option<UpdateInfo>, String> {
    state.lock()?.begin_check()?;
    let updater = app.updater_builder()
        .timeout(Duration::from_secs(15))
        .configure_client(|client| client.https_only(true).connect_timeout(Duration::from_secs(10)))
        .version_comparator(|current, release| policy::is_newer(&current, &release.version))
        .header("User-Agent", format!("TodoBall/{}", app.package_info().version))
        .and_then(|builder| builder.build());
    let result = match updater {
        Ok(updater) => updater.check().await.map_err(|error| format!("updater_check_failed: {error}")),
        Err(error) => Err(format!("updater_check_failed: {error}")),
    };
    let info = result.as_ref().ok().and_then(|update| update.as_ref()).map(|update| UpdateInfo {
        version: update.version.clone(),
        notes: update.body.clone(),
    });
    state.lock()?.checked(result)?;
    Ok(info)
}

/// Download only the checked candidate. The plugin returns bytes only after signature verification.
#[tauri::command]
pub async fn updater_download(state: State<'_, UpdaterState>) -> Result<(), String> {
    let mut update = state.lock()?.begin_download()?;
    update.timeout = Some(Duration::from_secs(120));
    let result = if update.download_url.scheme() != "https" {
        Err("updater_requires_https".into())
    } else {
        update.download(|_, _| {}, || {})
            .await
            .map_err(|error| format!("updater_download_failed: {error}"))
    };
    state.lock()?.downloaded(update, result)
}

/// Consume the verified download once. On Windows a successful installer launch exits this process.
#[tauri::command]
pub async fn updater_install(app: AppHandle, state: State<'_, UpdaterState>) -> Result<(), String> {
    crate::capture::reserve_install(&app)?;
    let (update, bytes) = match state.lock().and_then(|mut state| state.begin_install()) {
        Ok(download) => download,
        Err(error) => { crate::capture::release_install(&app); return Err(error); }
    };
    let result = tauri::async_runtime::spawn_blocking(move || {
        // Update::install verifies the signature again before modifying the application.
        update.install(bytes).map_err(|error| format!("updater_install_failed: {error}"))
    }).await.map_err(|error| format!("updater_install_failed: {error}")).and_then(|result| result);
    if result.is_err() { crate::capture::release_install(&app); }
    state.lock()?.installed(result)
}
