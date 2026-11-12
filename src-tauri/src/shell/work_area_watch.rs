//! Reconcile native window bounds after dragging and display/work-area changes.
use std::sync::{atomic::{AtomicBool, Ordering::SeqCst}, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};
use super::work_area::{self, Rect};

#[derive(Default)]
pub struct WorkAreaWatch {
    started: AtomicBool,
    changed: Mutex<Option<Instant>>,
}

impl WorkAreaWatch {
    pub fn changed(&self) {
        if let Ok(mut changed) = self.changed.lock() { *changed = Some(Instant::now()); }
    }
}

fn due(now: Instant, changed: Option<Instant>, checked: Instant, pressed: bool, transitioning: bool) -> bool {
    !pressed && !transitioning && match changed {
        Some(last) => now.saturating_duration_since(last) >= Duration::from_millis(150),
        None => now.saturating_duration_since(checked) >= Duration::from_secs(1),
    }
}

/// One owned worker handles move bursts and work-area changes without spawning a
/// timer per pointer movement. It never fights a held drag or an active morph.
pub fn start(app: &AppHandle) {
    if app.state::<super::ShellState>().work_area.started.swap(true, SeqCst) { return; }
    let app = app.clone();
    std::thread::spawn(move || {
        let mut checked = Instant::now();
        loop {
            std::thread::sleep(Duration::from_millis(100));
            if app.get_webview_window("main").is_none() { break; }
            let state = app.state::<super::ShellState>();
            let now = Instant::now();
            let changed = state.work_area.changed.lock().ok().and_then(|value| *value);
            if !due(now, changed, checked, false, state.transitioning.load(SeqCst)) || primary_button_pressed() { continue; }
            // Clear only the request we observed; a new event remains pending.
            if let Ok(mut value) = state.work_area.changed.lock() {
                if *value == changed { *value = None; }
            }
            let queued_app = app.clone();
            let _ = app.run_on_main_thread(move || {
                // Check again on the UI thread so a queued correction cannot
                // race a newly started drag or shell transition.
                if queued_app.state::<super::ShellState>().transitioning.load(SeqCst) || primary_button_pressed() { return; }
                if let Some(window) = queued_app.get_webview_window("main") { let _ = constrain(&window); }
            });
            checked = now;
        }
    });
}

pub fn constrain(window: &WebviewWindow) -> Result<(), String> {
    let position = window.outer_position().map_err(|e| e.to_string())?;
    let size = window.outer_size().map_err(|e| e.to_string())?;
    let current = Rect { x: position.x, y: position.y, width: size.width, height: size.height };
    let areas: Vec<_> = window.available_monitors().map_err(|e| e.to_string())?.iter().map(|monitor| {
        let area = monitor.work_area();
        Rect { x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height }
    }).collect();
    let Some(area) = work_area::select_area(current, &areas) else { return Ok(()); };
    let fitted = work_area::fit(current, area);
    if fitted.width != current.width || fitted.height != current.height {
        window.set_size(PhysicalSize::new(fitted.width, fitted.height)).map_err(|e| e.to_string())?;
    }
    let position = window.outer_position().map_err(|e| e.to_string())?;
    if fitted.x != position.x || fitted.y != position.y {
        window.set_position(PhysicalPosition::new(fitted.x, fitted.y)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn primary_button_pressed() -> bool {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" { fn CGEventSourceButtonState(state: i32, button: u32) -> bool; }
    // The combined session state observes the drag without capturing input or
    // requesting Accessibility/Input Monitoring permission.
    unsafe { CGEventSourceButtonState(0, 0) }
}

#[cfg(target_os = "windows")]
fn primary_button_pressed() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn GetAsyncKeyState(key: i32) -> i16;
        fn GetSystemMetrics(index: i32) -> i32;
    }
    unsafe { GetAsyncKeyState(if GetSystemMetrics(23) != 0 { 2 } else { 1 }) < 0 }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn primary_button_pressed() -> bool { false }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn waits_for_drag_release_and_does_not_interrupt_window_morphs() {
        let start = Instant::now();
        assert!(!due(start + Duration::from_millis(100), Some(start), start, false, false));
        assert!(!due(start + Duration::from_secs(2), Some(start), start, true, false));
        assert!(!due(start + Duration::from_secs(2), Some(start), start, false, true));
        assert!(due(start + Duration::from_millis(200), Some(start), start, false, false));
    }
    #[test]
    fn periodic_recheck_covers_work_area_or_display_changes_without_a_window_event() {
        let start = Instant::now();
        assert!(!due(start + Duration::from_millis(900), None, start, false, false));
        assert!(due(start + Duration::from_secs(1), None, start, false, false));
    }
}
