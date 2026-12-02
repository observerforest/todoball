//! Coordinates user-initiated quits across the task editor and independent capture webview.
mod state;
mod platform;

use std::{sync::{mpsc, Mutex}, time::Duration};
use tauri::{AppHandle, Manager, RunEvent, WebviewWindow};
use state::Session;

const SAVE_WINDOW: Duration = Duration::from_secs(5);
#[derive(Default)]
pub(crate) struct Quit(Mutex<Session>);

pub(crate) use platform::install;

pub(crate) fn active(app: &AppHandle) -> bool {
    app.state::<Quit>().0.lock().unwrap().active()
}

fn visit_windows(app: &AppHandle, mut visit: impl FnMut(WebviewWindow)) {
    for label in ["main", "quick-capture"] {
        if let Some(window) = app.get_webview_window(label) { visit(window); }
    }
}

pub(super) fn session_ending(app: &AppHandle) {
    visit_windows(app, |window| {
        let _ = window.eval("window.dispatchEvent(new Event('session-ending'))");
    });
}

fn notify(window: &WebviewWindow, event: &str, attempt: u32) {
    let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('{event}', {{ detail: {attempt} }}))"));
}

fn request_windows(app: &AppHandle, attempt: u32, system: bool) {
    let event = if system { "session-ending" } else { "quit-request" };
    if let Some(main) = app.get_webview_window("main") { notify(&main, event, attempt); }
    if let Some(capture) = app.get_webview_window("quick-capture") {
        if !crate::capture::reopen_submitted(app, attempt) { notify(&capture, event, attempt); }
    }
}

pub(crate) fn capture_presented(app: &AppHandle) {
    let pending = app.state::<Quit>().0.lock().unwrap().waiting_capture();
    if let (Some((attempt, system)), Some(window)) = (pending, app.get_webview_window("quick-capture")) {
        notify(&window, if system { "session-ending" } else { "quit-request" }, attempt);
    }
}

/// Called on the UI thread so capture creation cannot interleave with selection of participants.
pub(crate) fn request(app: &AppHandle) {
    let capture = app.get_webview_window("quick-capture").is_some();
    let Some(attempt) = app.state::<Quit>().0.lock().unwrap().request(capture) else { return; };
    let handle = app.clone();
    // Independent of all JS/IPC save promises, including a renderer that never replies.
    std::thread::spawn(move || {
        std::thread::sleep(SAVE_WINDOW);
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            if app.state::<Quit>().0.lock().unwrap().timeout(attempt) { user_prompt(&app, attempt); }
        });
    });
    request_windows(app, attempt, false);
}

fn user_prompt(app: &AppHandle, attempt: u32) {
    let choice = platform::discard(app);
    if !app.state::<Quit>().0.lock().unwrap().choose(choice == Some(true)) { return; }
    match choice {
        Some(true) => app.exit(0),
        Some(false) => request(app),
        None => {
            eprintln!("Could not display quit choices; leaving TodoBall open");
            visit_windows(app, |window| {
                let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('quit-cancelled', {{ detail: {attempt} }}))"));
            });
        }
    }
}

#[cfg(target_os = "macos")]
pub(super) fn begin_system(app: &AppHandle) {
    let capture = app.get_webview_window("quick-capture").is_some();
    let (attempt, previous) = {
        let state = app.state::<Quit>();
        let mut session = state.0.lock().unwrap();
        let previous = session.ordinary_attempt();
        let Some(attempt) = session.begin_system(capture) else { return; };
        (attempt, previous)
    };
    if let Some(old) = previous {
        visit_windows(app, |window| notify(&window, "quit-cancelled", old));
    }
    request_windows(app, attempt, true);
}

#[tauri::command]
pub(crate) fn finish_quit(window: WebviewWindow, attempt: u32, saved: bool) {
    let app = window.app_handle();
    if app.state::<Quit>().0.lock().unwrap().acknowledged(attempt, window.label(), saved) {
        #[cfg(target_os = "macos")]
        if app.state::<Quit>().0.lock().unwrap().system() {
            platform::allow_system();
            return;
        }
        app.exit(0);
    }
}

/// A stalled pre-install/restart save offers the same choices. Discard only exits the app.
#[tauri::command]
pub(crate) async fn update_quit_timeout(window: WebviewWindow) -> Result<bool, String> {
    if window.label() != "main" { return Err("quit_window_unavailable".into()); }
    let app = window.app_handle().clone();
    let (tx, rx) = mpsc::channel();
    window.run_on_main_thread(move || {
        if !app.state::<Quit>().0.lock().unwrap().start_update_prompt() {
            let _ = tx.send(Ok(false));
            return;
        }
        let choice = platform::discard(&app);
        let discard = choice == Some(true);
        if !app.state::<Quit>().0.lock().unwrap().choose(discard) {
            let _ = tx.send(Ok(false));
            return;
        }
        let _ = tx.send(choice.map(|v| !v).ok_or_else(|| "quit_prompt_unavailable".to_owned()));
        if discard { app.exit(0); }
    }).map_err(|err| err.to_string())?;
    tauri::async_runtime::spawn_blocking(move || rx.recv()).await
        .map_err(|err| err.to_string())?.map_err(|err| err.to_string())?
}

pub(crate) fn run_event(app: &AppHandle, event: RunEvent) {
    if let RunEvent::ExitRequested { code, api, .. } = event {
        // The update installer already drained storage. Tauri's restart is non-cancellable.
        if code == Some(tauri::RESTART_EXIT_CODE) || app.state::<Quit>().0.lock().unwrap().exiting() { return; }
        api.prevent_exit();
        request(app);
    }
}
