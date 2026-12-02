//! Session-only focus handoff for an independent quick-capture surface.
mod session;
mod presentation;
mod surface;
mod report;
mod companion;
mod visibility;
pub mod access;
pub use report::Report;
pub(crate) use surface::notify_task_change;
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

use std::sync::{Mutex, atomic::{AtomicBool, Ordering::SeqCst}};
use tauri::{AppHandle, Emitter, Manager};
use session::Session;

#[derive(Default)]
pub struct CaptureState { session: Mutex<Session<ActiveCapture>>, ready: AtomicBool }

struct ActiveCapture {
    target: Option<platform::Target>,
    presentation: presentation::Presentation,
    report: Report,
    companion: Option<companion::Companion>,
    closing: bool,
}

/// Acquire the external focus target before the frontend can show or focus TodoBall.
pub fn request(app: &AppHandle) {
    let app = app.clone();
    let handle = app.clone();
    if let Err(error) = handle.run_on_main_thread(move || {
        if !crate::quit::active(&app) { request_on_main(&app, None); }
    }) { eprintln!("Quick capture could not be scheduled: {error}"); }
}

/// Retry an explicit, failed submission through the normal visible session handshake.
/// Hidden and never-approved pages still cannot write through the task command.
pub(crate) fn reopen_submitted(app: &AppHandle, attempt: u32) -> bool {
    if !app.state::<CaptureState>().session.lock().is_ok_and(|s| s.needs_quit_reopen()) { return false; }
    request_on_main(app, Some(attempt));
    true
}

fn request_on_main(app: &AppHandle, quit_attempt: Option<u32>) {
    let window = match surface::window(app) {
        Ok(window) => window,
        Err(error) => { eprintln!("Quick capture window unavailable: {error}"); return; }
    };
    let generation = if let Ok(mut session) = app.state::<CaptureState>().session.lock() {
        match session.request(|| {
            let target = platform::acquire();
            match presentation::Presentation::begin(&window) {
                Ok(presentation) => Ok(Some(ActiveCapture { target, presentation, report: Report::default(), companion: None, closing: false })),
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
    let mut offer = serde_json::json!({"surface":"detached", "phase":"open", "generation":generation});
    if let Some(attempt) = quit_attempt { offer["quitAttempt"] = attempt.into(); }
    if app.emit_to("main", "capture-request", offer).is_err() {
        let _ = finish_on_main(app, false, Some(generation));
    }
}

fn finish_on_main(app: &AppHandle, restore: bool, generation: Option<u32>) -> Result<bool, String> {
    let target = {
        let state = app.state::<CaptureState>();
        let mut session = state.session.lock().map_err(|_| "Capture state unavailable")?;
        let Some(active) = session.target_mut(generation) else { return Ok(false); };
        if active.report.pending { return Err("capture_save_pending".into()); }
        active.closing = true;
        active.target.take()
    };
    // Never hold the session lock across AppKit calls: focus/hide can synchronously
    // deliver another window event. Return focus before hiding to retain its Space.
    let restored = target.map(|target| platform::finish(target, restore)).unwrap_or(false);
    if let Some(window) = app.get_webview_window(surface::LABEL) {
        if let Err(error) = visibility::hide_confirmed(
            || window.hide().map_err(|error| error.to_string()),
            || window.is_visible().map_err(|error| error.to_string()),
        ) {
            recover_close(app, generation);
            return Err(error); // Frontend restores the draft, editing and Escape.
        }
    }
    let companion = app.state::<CaptureState>().session.lock().map_err(|_| "Capture state unavailable")?
        .target_mut(generation).and_then(|active| active.companion.clone());
    if let Some(companion) = companion {
        if let Err(error) = companion.restore() {
            // Keep the owning guard in this session. Escape or the next explicit
            // close retries restoration; never discard a still-cloaked ball.
            recover_close(app, generation);
            return Err(error);
        }
    }
    let active = app.state::<CaptureState>().session.lock().map_err(|_| "Capture state unavailable")?.finish_if_current(generation);
    if let Some(active) = active {
        active.presentation.restore();
        let _ = app.emit_to("main", "capture-request", serde_json::json!({"surface":"detached", "phase":"close", "generation":generation}));
        Ok(restored)
    } else { Ok(false) }
}

fn recover_close(app: &AppHandle, generation: Option<u32>) {
    let companion = app.state::<CaptureState>().session.lock().ok().and_then(|mut session| {
        let active = session.target_mut(generation)?;
        active.closing = false;
        active.report.active = true;
        active.companion.clone()
    });
    if let Some(companion) = companion { let _ = companion.hide(); }
    if let (Some(window), Some(generation)) = (app.get_webview_window(surface::LABEL), generation) {
        let _ = surface::present(&window, generation);
    }
}

fn offer_session(app: &AppHandle, generation: u32) -> Result<bool, String> {
    if !app.state::<CaptureState>().ready.load(SeqCst) { return Ok(false); }
    let retry = {
        let state = app.state::<CaptureState>();
        let mut session = state.session.lock().map_err(|_| "Capture state unavailable")?;
        if session.ready_generation() != Some(generation) || session.target_mut(Some(generation)).is_none_or(|active| active.closing) { return Ok(false); }
        session.offer(generation)
    };
    surface::offer(app, generation)?;
    if retry {
        let app = app.clone();
        // A lost event cannot display a non-editable window. Retry the same
        // generation at most three times, then discard only that unopened session.
        std::thread::spawn(move || {
            for (index, delay) in [100, 200, 400, 800].into_iter().enumerate() {
                std::thread::sleep(std::time::Duration::from_millis(delay));
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || {
                    if ready_generation(&handle) != Some(generation) || acknowledged_generation(&handle) == Some(generation) { return; }
                    if index == 3 {
                        let unopened = handle.state::<CaptureState>().session.lock().ok()
                            .is_some_and(|session| session.may_expire_offer(generation));
                        if unopened { let _ = finish_on_main(&handle, false, Some(generation)); }
                    }
                    else { let _ = surface::offer(&handle, generation); }
                });
            }
        });
    }
    Ok(true)
}

fn present_acknowledged(app: &AppHandle, generation: u32) -> Result<bool, String> {
    let existing = app.state::<CaptureState>().session.lock().map_err(|_| "Capture state unavailable")?
        .target_mut(Some(generation)).and_then(|active| active.companion.clone());
    let companion = match existing.map(Ok).unwrap_or_else(|| companion::Companion::prepare(app)) {
        Ok(companion) => companion,
        Err(error) => { let _ = finish_on_main(app, false, Some(generation)); return Err(error); }
    };
    let current = {
        let state = app.state::<CaptureState>();
        let mut session = state.session.lock().map_err(|_| "Capture state unavailable")?;
        if let Some(active) = session.target_mut(Some(generation)) {
            active.closing = false;
            if active.companion.is_none() { active.companion = Some(companion.clone()); }
            true
        } else { false }
    };
    if !current { return Ok(false); }
    if let Err(error) = companion.hide() {
        let _ = finish_on_main(app, false, Some(generation));
        return Err(error);
    }
    let result = app.get_webview_window(surface::LABEL).ok_or_else(|| "Capture window unavailable".to_owned())
        .and_then(|window| surface::present(&window, generation).map(|()| true));
    if result.is_err() { let _ = finish_on_main(app, false, Some(generation)); }
    else { crate::quit::capture_presented(app); }
    result
}

pub fn acknowledged_generation(app: &AppHandle) -> Option<u32> {
    app.state::<CaptureState>().session.lock().ok().and_then(|session| session.acknowledged_generation())
}

pub fn can_blur(app: &AppHandle) -> bool {
    app.state::<CaptureState>().session.lock().ok().map(|mut session| {
        let generation = session.acknowledged_generation();
        session.target_mut(generation).is_some_and(|active| !active.closing)
    }).unwrap_or(false)
}

pub fn window_focused(app: &AppHandle) { surface::focused(app); }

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
    if caller != surface::LABEL { return Err("capture_not_active".into()); }
    state.session.lock().map_err(|_| "Capture state unavailable")?.begin_write()?;
    // The installer must wait for an admitted write, but focus/quit events on
    // the UI thread must never wait for the disk operation under this mutex.
    struct Pending<'a>(&'a CaptureState);
    impl Drop for Pending<'_> {
        fn drop(&mut self) { self.0.session.lock().unwrap_or_else(|e| e.into_inner()).finish_write(); }
    }
    let _pending = Pending(&state);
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
            let mut first_acknowledgement = false;
            let accepted = app.state::<CaptureState>().session.lock().ok().map(|mut session| {
                if activate.is_some() || !report::can_report(&caller, generation, session.ready_generation(), report) { return false; }
                if let Some(active) = session.target_mut(generation) { active.report = report; }
                session.remember_draft(report.has_draft);
                session.remember_submission(report.has_submitted);
                if report.active { first_acknowledgement = session.acknowledge(generation); }
                true
            }).unwrap_or(false);
            if !accepted { Err("capture_report_rejected".to_owned()) }
            else {
                let result = if first_acknowledgement { present_acknowledged(&app, generation.unwrap()) }
                    else if report.active { Ok(true) } else { finish_on_main(&app, restore.unwrap_or(true), generation) };
                if result.is_ok() { let _ = app.emit_to("main", "capture-request", serde_json::json!({
                    "surface":"detached", "phase":"state", "generation":generation,
                    "active":report.active, "pending":report.pending, "hasDraft":report.has_draft, "saved":report.saved,
                })); }
                result
            }
        } else if caller == surface::LABEL && activate == Some(true) && generation.is_none() {
            // This call comes after the page has installed all listeners. It also
            // lets a later focus event pull the current session again.
            app.state::<CaptureState>().ready.store(true, SeqCst);
            match ready_generation(&app) { Some(generation) => offer_session(&app, generation), None => Ok(false) }
        } else if caller == "main" {
            match activate {
                Some(true) => {
                    let approved = app.state::<CaptureState>().session.lock().ok().map(|mut session| session.approve(generation)).unwrap_or(false);
                    if approved {
                        let result = offer_session(&app, generation.unwrap());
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
