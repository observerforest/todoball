//! Session-only tray minimization, independent of the saved bubble visibility preference.
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct MinimizeState(AtomicBool);

impl MinimizeState {
    fn change(&self, minimized: bool, apply: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
        // Mark hiding before the OS emits blur, so it cannot trigger a collapse.
        let previous = self.0.swap(minimized, SeqCst);
        if let Err(error) = apply() {
            self.0.store(previous, SeqCst);
            return Err(error);
        }
        Ok(())
    }
}

pub fn is_minimized(app: &AppHandle) -> bool {
    app.state::<MinimizeState>().0.load(SeqCst)
}

/// Hide the entire window without touching timers, drafts or persisted preferences.
#[tauri::command]
pub fn set_minimized(app: AppHandle, minimized: bool) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("Todo window is unavailable")?;
    app.state::<MinimizeState>().change(minimized, || {
        if minimized {
            window.hide().map_err(|error| error.to_string())
        } else {
            window.show().map_err(|error| error.to_string())?;
            let _ = window.set_focus();
            Ok(())
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hide_is_visible_to_blur_handlers_before_the_window_operation() {
        let state = MinimizeState::default();
        state.change(true, || { assert!(state.0.load(SeqCst)); Ok(()) }).unwrap();
        assert!(state.0.load(SeqCst));
        state.change(false, || Ok(())).unwrap();
        assert!(!state.0.load(SeqCst));
    }

    #[test]
    fn failed_window_operations_preserve_the_previous_visibility_state() {
        let state = MinimizeState::default();
        assert!(state.change(true, || Err("hide failed".into())).is_err());
        assert!(!state.0.load(SeqCst));
        state.change(true, || Ok(())).unwrap();
        assert!(state.change(false, || Err("show failed".into())).is_err());
        assert!(state.0.load(SeqCst));
        state.change(false, || Ok(())).unwrap();
        assert!(!state.0.load(SeqCst));
    }
}
