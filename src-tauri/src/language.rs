use std::sync::atomic::{AtomicU8, Ordering::SeqCst};
use tauri::{menu::{Menu, MenuItem}, AppHandle, Manager, Wry};

/// Native labels share the frontend's local language preference.
pub struct LanguageState {
    // 0 means the page has not resolved the saved preference / system locale yet.
    selection: AtomicU8,
    toggle_ball: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

impl LanguageState {
    pub fn new(toggle_ball: MenuItem<Wry>, quit: MenuItem<Wry>) -> Self {
        Self { selection: AtomicU8::new(0), toggle_ball, quit }
    }

    pub fn is_english(&self) -> Option<bool> {
        match self.selection.load(SeqCst) { 1 => Some(false), 2 => Some(true), _ => None }
    }
}

#[tauri::command]
pub fn set_language(app: AppHandle, language: String) -> Result<(), String> {
    let state = app.state::<LanguageState>();
    let english = language == "en";
    state.toggle_ball.set_text(if english { "Show / hide bubble" } else { "显示 / 隐藏悬浮球" })
        .map_err(|e| e.to_string())?;
    state.quit.set_text(if english { "Quit TodoBall" } else { "退出 TodoBall" })
        .map_err(|e| e.to_string())?;
    // Attach only translated items: the native side does not guess a different
    // startup language while the shared frontend preference is loading.
    if let Some(tray) = app.tray_by_id("main-tray") {
        let menu = Menu::with_items(&app, &[&state.toggle_ball, &state.quit]).map_err(|e| e.to_string())?;
        tray.set_menu(Some(menu)).map_err(|e| e.to_string())?;
    }
    state.selection.store(if english { 2 } else { 1 }, SeqCst);
    Ok(())
}
