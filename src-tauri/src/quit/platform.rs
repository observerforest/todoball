//! Hooks only TodoBall's AppKit delegate or its own main HWND.
use std::sync::OnceLock;
use tauri::{AppHandle, Manager};

static APP: OnceLock<AppHandle> = OnceLock::new();

extern "C" fn session_ending() {
    if let Some(app) = APP.get() { super::session_ending(app); }
}

#[cfg(target_os = "macos")]
extern "C" fn request() {
    if let Some(app) = APP.get() { super::request(app); }
}

#[cfg(target_os = "macos")]
extern "C" fn begin_system() {
    if let Some(app) = APP.get() { super::begin_system(app); }
}

#[cfg(target_os = "macos")]
extern "C" fn release_system() {
    if let Some(app) = APP.get() { app.state::<super::Quit>().0.lock().unwrap().release_system(); }
}

#[cfg(target_os = "macos")]
pub(super) fn allow_system() { unsafe { tb_quit_allow_system() } }

#[cfg(target_os = "macos")]
extern "C" {
    fn tb_quit_allow_system();
    fn tb_quit_install(request: extern "C" fn(), ending: extern "C" fn(), system: extern "C" fn(), release: extern "C" fn(), maximum_ms: u32) -> bool;
}

#[cfg(target_os = "windows")]
extern "C" {
    fn tb_quit_install(window: *mut std::ffi::c_void, ending: extern "C" fn()) -> bool;
}

#[cfg(target_os = "macos")]
extern "C" { fn tb_quit_discard(english: bool) -> bool; }
#[cfg(target_os = "windows")]
extern "C" { fn tb_quit_discard(english: bool) -> i32; }

pub(crate) fn install(app: &AppHandle) -> Result<(), String> {
    APP.set(app.clone()).map_err(|_| "quit_handler_already_installed")?;
    #[cfg(target_os = "macos")]
    let installed = unsafe { tb_quit_install(request, session_ending, begin_system, release_system, super::SAVE_WINDOW.as_millis() as u32) };
    #[cfg(target_os = "windows")]
    let installed = {
        app.get_webview_window("main").and_then(|window| window.hwnd().ok())
            .is_some_and(|hwnd| unsafe { tb_quit_install(hwnd.0, session_ending) })
    };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let installed = true;
    if !installed { eprintln!("Early system session-end notification unavailable"); }
    Ok(())
}

pub(super) fn discard(app: &AppHandle) -> Option<bool> {
    let english = app.state::<crate::language::LanguageState>().is_english().unwrap_or(false);
    #[cfg(target_os = "macos")]
    return Some(unsafe { tb_quit_discard(english) });
    #[cfg(target_os = "windows")]
    return match unsafe { tb_quit_discard(english) } { 0 => Some(false), 1 => Some(true), _ => None };
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    { let _ = english; None }
}
