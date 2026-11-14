//! Session-only focus handoff for an independent quick-capture surface.
mod session;
mod presentation;
mod surface;
mod report;
pub mod access;
pub use report::Report;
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

use std::sync::{Mutex, atomic::AtomicBool};
use tauri::{AppHandle, Emitter, Manager};
use session::Session;

#[derive(Default)]
pub struct CaptureState { session: Mutex<Session<ActiveCapture>>, ready: AtomicBool }

struct ActiveCapture {
    target: Option<platform::Target>,
    presentation: presentation::Presentation,
    report: Report,
}

/// Acquire the external focus target before the frontend can show or focus TodoBall.
pub fn request(app: &AppHandle) {
    let app = app.clone();
    let handle = app.clone();
    if let Err(error) = handle.run_on_main_thread(move || {
        let window = match surface::window(&app) {
            Ok(window) => window,
            Err(error) => { eprintln!("Quick capture window unavailable: {error}"); return; }
        };
        let generation = if let Ok(mut session) = app.state::<CaptureState>().session.lock() {
            match session.request(|| {
                let target = platform::acquire();
                match presentation::Presentation::begin(&window) {
                    Ok(presentation) => Ok(Some(ActiveCapture { target, presentation, report: Report::default() })),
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
        // The main window confirms its update lock before this input can be shown.
        if app.emit_to("main", "capture-request", serde_json::json!({"surface":"detached", "phase":"open", "generation":generation})).is_err() {
            let _ = finish_on_main(&app, false, Some(generation));
        }
    }) { eprintln!("Quick capture could not be scheduled: {error}"); }
}

fn finish_on_main(app: &AppHandle, restore: bool, generation: Option<u32>) -> Result<bool, String> {
    let (target, restored) = {
        let state = app.state::<CaptureState>();
        let mut session = state.session.lock().map_err(|_| "Capture state unavailable")?;
        let Some(active) = session.target_mut(generation) else { return Ok(false); };
        if active.report.pending { return Err("capture_save_pending".into()); }
        // Return activation while the input still owns focus; hiding first can
        // let AppKit select the ordinary main window on another Space. The
        // frontend has already faded the input, and this window never draws a ball.
        let restored = active.target.take().map(|target| platform::finish(target, restore)).unwrap_or(false);
        // A failed hide retains the session/presentation and the draft guard.
        if let Some(window) = app.get_webview_window(surface::LABEL) {
            window.hide().map_err(|error| error.to_string())?;
        }
        (session.finish_if_current(generation), restored)
    };
    Ok(target.map(|value| {
        value.presentation.restore();
        let _ = app.emit_to("main", "capture-request", serde_json::json!({"surface":"detached", "phase":"close", "generation":generation}));
        restored
    }).unwrap_or(false))
}

pub fn ready_generation(app: &AppHandle) -> Option<u32> {
    app.state::<CaptureState>().session.lock().ok().and_then(|session| session.ready_generation())
}

/// Reserve installation under the same lock that creates native capture sessions.
pub fn reserve_install(app: &AppHandle) -> Result<(), String> {
    app.state::<CaptureState>().session.lock().map_err(|_| "Capture state unavailable")?.reserve_install()
}

pub fn release_install(app: &AppHandle) {
    if let Ok(mut session) = app.state::<CaptureState>().session.lock() { session.release_install(); }
}

/// Keep an input write inside its approved session and outside installer activation.
pub fn with_task_write<T>(app: &AppHandle, caller: &str, write: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
    if caller == "main" { return write(); }
    let state = app.state::<CaptureState>();
    let session = state.session.lock().map_err(|_| "Capture state unavailable")?;
    if caller != surface::LABEL || session.ready_generation().is_none() { return Err("capture_not_active".into()); }
    write()
}

/// Route only the independent input window's focus loss through its pending-save guard.
pub fn window_blurred(app: &AppHandle) { surface::blur(app); }

pub fn window_close_requested(app: &AppHandle) { surface::dismiss(app); }

/// Used by native focus-loss handling; input-method panels can leave the app frontmost.
pub fn owns_focus() -> bool { platform::owns_focus() }

/// Forget an obsolete target without moving focus, e.g. after the user clicks another app.
pub fn abandon(app: &AppHandle) {
    // Snapshot before scheduling: a delayed blur must not discard a newer hotkey request.
    let generation = app.state::<CaptureState>().session.lock().ok().and_then(|session| session.current_generation());
    let app = app.clone();
    let handle = app.clone();
    let _ = handle.run_on_main_thread(move || { let _ = finish_on_main(&app, false, generation); });
}

/// Finish once after collapse. restore=false clears a capture when opening the full card.
/// The result reports the OS activation attempt; refusal does not change saved task data.
/// Missing or stale generation tokens are safe no-ops, including delayed recovery calls.
#[tauri::command]
pub async fn finish_capture(app: AppHandle, window: tauri::WebviewWindow, restore: Option<bool>, generation: Option<u32>, report: Option<Report>, activate: Option<bool>) -> Result<bool, String> {
    let caller = window.label().to_owned();
    let (sender, receiver) = std::sync::mpsc::channel();
    let handle = app.clone();
    handle.run_on_main_thread(move || {
        let result = if let Some(report) = report {
            let accepted = app.state::<CaptureState>().session.lock().ok().map(|mut session| {
                if activate.is_some() || !report::can_report(&caller, generation, session.ready_generation(), report) { return false; }
                if let Some(active) = session.target_mut(generation) { active.report = report; }
                session.remember_draft(report.has_draft);
                true
            }).unwrap_or(false);
            if !accepted { Err("capture_report_rejected".to_owned()) }
            else {
                let result = if report.active { Ok(true) } else { finish_on_main(&app, restore.unwrap_or(true), generation) };
                if result.is_ok() { let _ = app.emit_to("main", "capture-request", serde_json::json!({
                    "surface":"detached", "phase":"state", "generation":generation,
                    "active":report.active, "pending":report.pending, "hasDraft":report.has_draft, "saved":report.saved,
                })); }
                result
            }
        } else if caller == "main" {
            match activate {
                Some(true) => {
                    let approved = app.state::<CaptureState>().session.lock().ok().map(|mut session| session.approve(generation)).unwrap_or(false);
                    if approved {
                        let result = app.get_webview_window(surface::LABEL).ok_or_else(|| "Capture window unavailable".to_owned())
                            .and_then(|window| surface::present(&window, generation.unwrap()).map(|()| true));
                        if result.is_err() { let _ = finish_on_main(&app, false, generation); }
                        result
                    } else { Ok(false) }
                }
                Some(false) if ready_generation(&app) == generation => Ok(false),
                _ => finish_on_main(&app, restore.unwrap_or(true), generation),
            }
        } else { Err("capture_report_required".to_owned()) };
        let _ = sender.send(result);
    }).map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || receiver.recv().map_err(|_| "Capture focus result unavailable".to_owned()))
        .await.map_err(|error| error.to_string())??
}
