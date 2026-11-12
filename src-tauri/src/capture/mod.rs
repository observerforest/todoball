//! Session-only focus handoff for the main window's quick-capture surface.
mod session;
mod presentation;
#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod platform;
#[cfg(target_os = "windows")]
#[path = "windows.rs"]
mod platform;
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod platform {
    pub struct Target;
    pub fn acquire() -> Option<Target> { None }
    pub fn owns_focus() -> bool { false }
    pub fn finish(_: Target, _: bool) -> bool { false }
}

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};
use session::Session;

#[derive(Default)]
pub struct CaptureState(Mutex<Session<ActiveCapture>>);

struct ActiveCapture {
    target: Option<platform::Target>,
    presentation: presentation::Presentation,
}

/// Acquire the external focus target before the frontend can show or focus TodoBall.
pub fn request(app: &AppHandle) {
    let app = app.clone();
    let handle = app.clone();
    if let Err(error) = handle.run_on_main_thread(move || {
        let Some(window) = app.get_webview_window("main") else { return; };
        let generation = if let Ok(mut session) = app.state::<CaptureState>().0.lock() {
            match session.try_begin(|| {
                let target = platform::acquire();
                match presentation::Presentation::begin(&window) {
                    Ok(presentation) => Ok(Some(ActiveCapture { target, presentation })),
                    Err(error) => {
                        if let Some(target) = target { platform::finish(target, false); }
                        Err(error)
                    }
                }
            }) {
                Ok(generation) => generation,
                Err(error) => { eprintln!("Quick capture could not be presented: {error}"); return; }
            }
        } else { return; };
        // Leaving click-through is transient and uses the same main window.
        if let Err(error) = crate::shell::set_ghost(app.clone(), false) {
            finish_on_main(&app, false, Some(generation));
            eprintln!("Quick capture could not receive input: {error}");
            return;
        }
        if app.emit("capture-request", generation).is_err() { finish_on_main(&app, false, Some(generation)); }
    }) { eprintln!("Quick capture could not be scheduled: {error}"); }
}

fn finish_on_main(app: &AppHandle, restore: bool, generation: Option<u32>) -> bool {
    let target = app.state::<CaptureState>().0.lock().ok().and_then(|mut session| session.finish_if_current(generation));
    target.map(|value| {
        let restored = value.target.map(|target| platform::finish(target, restore)).unwrap_or(false);
        value.presentation.restore();
        restored
    }).unwrap_or(false)
}

/// Used by native focus-loss handling; input-method panels can leave the app frontmost.
pub fn owns_focus() -> bool { platform::owns_focus() }

/// Forget an obsolete target without moving focus, e.g. after the user clicks another app.
pub fn abandon(app: &AppHandle) {
    // Snapshot before scheduling: a delayed blur must not discard a newer hotkey request.
    let generation = app.state::<CaptureState>().0.lock().ok().and_then(|session| session.current_generation());
    let app = app.clone();
    let handle = app.clone();
    let _ = handle.run_on_main_thread(move || { finish_on_main(&app, false, generation); });
}

/// Finish once after collapse. restore=false clears a capture when opening the full card.
/// The result reports the OS activation attempt; refusal does not change saved task data.
/// Missing or stale generation tokens are safe no-ops, including delayed recovery calls.
#[tauri::command]
pub async fn finish_capture(app: AppHandle, restore: Option<bool>, generation: Option<u32>) -> Result<bool, String> {
    let (sender, receiver) = std::sync::mpsc::channel();
    let handle = app.clone();
    handle.run_on_main_thread(move || {
        let _ = sender.send(finish_on_main(&app, restore.unwrap_or(true), generation));
    }).map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || receiver.recv().map_err(|_| "Capture focus result unavailable".to_owned()))
        .await.map_err(|error| error.to_string())?
}
