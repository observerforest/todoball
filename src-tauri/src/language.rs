use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use tauri::{menu::MenuItem, AppHandle, Manager, Wry};

/// Native labels share the frontend's local language preference.
pub struct LanguageState {
    english: AtomicBool,
    toggle_ball: MenuItem<Wry>,
    quit: MenuItem<Wry>,
}

impl LanguageState {
    pub fn new(toggle_ball: MenuItem<Wry>, quit: MenuItem<Wry>) -> Self {
        Self { english: AtomicBool::new(false), toggle_ball, quit }
    }

    pub fn reminder_title(&self) -> &'static str {
        if self.is_english() { "Task reminder" } else { "待办提醒" }
    }

    pub fn is_english(&self) -> bool {
        self.english.load(SeqCst)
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
    state.english.store(english, SeqCst);
    Ok(())
}
