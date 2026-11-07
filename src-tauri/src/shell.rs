//! One native window: a 56px collapsed ball or a panel with an animated web surface.
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewWindow};
use tauri_plugin_positioner::{Position, WindowExt};

const BALL: f64 = 56.0;

#[derive(Default)]
pub struct ShellState {
    expanded: AtomicBool,
    transitioning: AtomicBool,
    pinned: AtomicBool,
    ghost: AtomicBool,
    hidden: AtomicBool,
    offset: Mutex<(f64, f64)>,
    planned: Mutex<Option<(i32, i32, f64, f64)>>,
    last_auto_hide: Mutex<Option<Instant>>,
}

#[derive(Deserialize, Serialize)]
pub struct SavedPosition { x: i32, y: i32 }

#[derive(Serialize)]
pub struct Geometry { x: f64, y: f64, width: f64, height: f64 }

fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window("main").ok_or_else(|| "Todo window is unavailable".into())
}
fn hidden_flag(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("ball-hidden"))
}
fn request(app: &AppHandle, expanded: bool) {
    let _ = app.emit("shell-request", expanded);
}

/// Initialize only after the web surface has installed its event listeners.
#[tauri::command]
pub fn shell_ready(app: AppHandle, saved: Option<SavedPosition>) -> Result<(), String> {
    let w = window(&app)?;
    let state = app.state::<ShellState>();
    state.expanded.store(false, SeqCst);
    state.transitioning.store(false, SeqCst);
    state.ghost.store(false, SeqCst);
    let _ = app.emit("ghost-changed", false);
    w.set_ignore_cursor_events(false).map_err(|e| e.to_string())?;
    // Unsupported on Windows: this convenience must not prevent startup.
    let _ = w.set_visible_on_all_workspaces(true);
    w.set_size(LogicalSize::new(BALL, BALL)).map_err(|e| e.to_string())?;
    let monitors = w.available_monitors().map_err(|e| e.to_string())?;
    let valid = saved.filter(|p| monitors.iter().any(|m| {
        let area = m.work_area();
        let size = (BALL * m.scale_factor()).round() as i32;
        p.x >= area.position.x && p.y >= area.position.y
            && p.x + size <= area.position.x + area.size.width as i32
            && p.y + size <= area.position.y + area.size.height as i32
    }));
    if let Some(p) = valid {
        w.set_position(PhysicalPosition::new(p.x, p.y)).map_err(|e| e.to_string())?;
    } else {
        w.move_window(Position::RightCenter).map_err(|e| e.to_string())?;
        let p = w.outer_position().map_err(|e| e.to_string())?;
        let scale = w.scale_factor().map_err(|e| e.to_string())?;
        w.set_position(PhysicalPosition::new(p.x - (24.0 * scale) as i32, p.y)).map_err(|e| e.to_string())?;
    }
    let hidden = hidden_flag(&app).map(|p| p.exists()).unwrap_or(false);
    state.hidden.store(hidden, SeqCst);
    if hidden { w.hide().map_err(|e| e.to_string())?; }
    else { w.show().map_err(|e| e.to_string())?; }
    Ok(())
}

/// Plan geometry before resizing so the page can anchor its ball to the host edges.
#[tauri::command]
pub fn plan_shell(app: AppHandle, expanded: bool) -> Result<Geometry, String> {
    let w = window(&app)?;
    let state = app.state::<ShellState>();
    state.transitioning.store(true, SeqCst);
    let result = (|| {
        let scale = w.scale_factor().map_err(|e| e.to_string())?;
        if expanded {
            let p = w.outer_position().map_err(|e| e.to_string())?;
            let monitor = w.current_monitor().map_err(|e| e.to_string())?
                .or(w.primary_monitor().map_err(|e| e.to_string())?)
                .ok_or("No display available")?;
            let area = monitor.work_area();
            let width = 340.0_f64.min(area.size.width as f64 / scale);
            let height = 500.0_f64.min(area.size.height as f64 / scale);
            let right = area.position.x + area.size.width as i32;
            let bottom = area.position.y + area.size.height as i32;
            let bx = p.x.clamp(area.position.x, (right - (BALL * scale).round() as i32).max(area.position.x));
            let by = p.y.clamp(area.position.y, (bottom - (BALL * scale).round() as i32).max(area.position.y));
            let left = bx.clamp(area.position.x, (right - (width * scale).round() as i32).max(area.position.x));
            let top = by.clamp(area.position.y, (bottom - (height * scale).round() as i32).max(area.position.y));
            let x = (bx - left) as f64 / scale;
            let y = (by - top) as f64 / scale;
            *state.offset.lock().map_err(|e| e.to_string())? = (x, y);
            *state.planned.lock().map_err(|e| e.to_string())? = Some((left, top, width, height));
            Ok(Geometry { x, y, width, height })
        } else {
            let (x, y) = *state.offset.lock().map_err(|e| e.to_string())?;
            let size = w.inner_size().map_err(|e| e.to_string())?;
            Ok(Geometry { x, y, width: size.width as f64 / scale, height: size.height as f64 / scale })
        }
    })();
    if result.is_err() { state.transitioning.store(false, SeqCst); }
    result
}

/// Apply the planned host bounds after the page has installed viewport-relative anchoring.
#[tauri::command]
pub fn prepare_shell(app: AppHandle, expanded: bool) -> Result<(), String> {
    if !expanded { return Ok(()); }
    let w = window(&app)?;
    let state = app.state::<ShellState>();
    let (left, top, width, height) = state.planned.lock().map_err(|e| e.to_string())?
        .take().ok_or("No planned transition")?;
    w.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
    w.set_position(PhysicalPosition::new(left, top)).map_err(|e| e.to_string())?;
    w.show().map_err(|e| e.to_string())
}

/// Shrink only after the surface reaches its ball shape, removing transparent hit area.
#[tauri::command]
pub fn finish_shell(app: AppHandle, expanded: bool) -> Result<SavedPosition, String> {
    let w = window(&app)?;
    let state = app.state::<ShellState>();
    let result = (|| {
        if !expanded {
            let scale = w.scale_factor().map_err(|e| e.to_string())?;
            let p = w.outer_position().map_err(|e| e.to_string())?;
            let (x, y) = *state.offset.lock().map_err(|e| e.to_string())?;
            w.set_size(LogicalSize::new(BALL, BALL)).map_err(|e| e.to_string())?;
            w.set_position(PhysicalPosition::new(p.x + (x * scale).round() as i32, p.y + (y * scale).round() as i32)).map_err(|e| e.to_string())?;
            if state.hidden.load(SeqCst) { w.hide().map_err(|e| e.to_string())?; }
        } else {
            w.set_focus().map_err(|e| e.to_string())?;
        }
        state.expanded.store(expanded, SeqCst);
        let p = w.outer_position().map_err(|e| e.to_string())?;
        Ok(SavedPosition { x: p.x, y: p.y })
    })();
    state.transitioning.store(false, SeqCst);
    result
}

#[tauri::command]
pub fn set_pinned(app: AppHandle, pinned: bool) {
    app.state::<ShellState>().pinned.store(pinned, SeqCst);
}

#[tauri::command]
pub fn set_ghost(app: AppHandle, ghost: bool) -> Result<(), String> {
    window(&app)?.set_ignore_cursor_events(ghost).map_err(|e| e.to_string())?;
    app.state::<ShellState>().ghost.store(ghost, SeqCst);
    app.emit("ghost-changed", ghost).map_err(|e| e.to_string())
}

/// Tray and keyboard use the same morph request as clicking the ball.
pub fn toggle(app: &AppHandle) {
    let state = app.state::<ShellState>();
    if state.ghost.load(SeqCst) {
        let _ = set_ghost(app.clone(), false);
        if let Ok(w) = window(app) { let _ = w.set_focus(); }
        return;
    }
    if state.transitioning.load(SeqCst) { return; }
    let recently_collapsed = state.last_auto_hide.lock().ok().and_then(|t| *t)
        .map(|t| t.elapsed() < Duration::from_millis(250)).unwrap_or(false);
    if !recently_collapsed { request(app, !state.expanded.load(SeqCst)); }
}

pub fn blur(app: &AppHandle) {
    let state = app.state::<ShellState>();
    if state.expanded.load(SeqCst) && !state.transitioning.load(SeqCst)
        && !state.pinned.load(SeqCst) && !state.ghost.load(SeqCst) {
        if let Ok(mut t) = state.last_auto_hide.lock() { *t = Some(Instant::now()); }
        request(app, false);
    }
}

pub fn toggle_visible(app: &AppHandle) {
    let state = app.state::<ShellState>();
    let hidden = !state.hidden.load(SeqCst);
    state.hidden.store(hidden, SeqCst);
    if !state.expanded.load(SeqCst) && !state.transitioning.load(SeqCst) {
        if let Ok(w) = window(app) { let _ = if hidden { w.hide() } else { w.show() }; }
    }
    if let Some(flag) = hidden_flag(app) {
        if hidden {
            let _ = std::fs::create_dir_all(flag.parent().unwrap_or(&flag));
            let _ = std::fs::write(flag, "");
        } else { let _ = std::fs::remove_file(flag); }
    }
}
