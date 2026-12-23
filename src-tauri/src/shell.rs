//! One native window: a collapsed ball/timer capsule or an animated panel.
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, WebviewWindow};
#[cfg(target_os = "macos")]
use tauri::LogicalPosition;
#[cfg(not(target_os = "macos"))]
use tauri_plugin_positioner::{Position, WindowExt};
pub(crate) mod login_window;
mod login_anchor;
mod work_area;
mod work_area_watch;
#[cfg(target_os = "macos")]
mod startup;

const BALL: f64 = 56.0;
const CAPSULE_WIDTH: f64 = 280.0;
const PANEL_WIDTH: f64 = 360.0;
const PANEL_HEIGHT: f64 = 620.0;
const CAPTURE_HEIGHT: f64 = 80.0;

#[derive(Default)]
pub struct ShellState {
    expanded: AtomicBool,
    capture: AtomicBool,
    transitioning: AtomicBool,
    pinned: AtomicBool,
    ghost: AtomicBool,
    hidden: AtomicBool,
    offset: Mutex<(f64, f64)>,
    collapsed: Mutex<WindowSize>,
    login_anchor: Mutex<login_anchor::LoginAnchor>,
    planned: Mutex<Option<(i32, i32, f64, f64)>>,
    normal_bounds: Mutex<Option<NormalBounds>>,
    last_auto_hide: Mutex<Option<Instant>>,
    work_area: work_area_watch::WorkAreaWatch,
}

#[derive(Deserialize, Serialize)]
pub struct SavedPosition { x: i32, y: i32 }

#[derive(Serialize)]
pub struct Geometry { x: f64, y: f64, width: f64, height: f64 }

#[derive(Clone, Copy, Deserialize)]
pub struct WindowSize { width: f64, height: f64 }

impl Default for WindowSize {
    fn default() -> Self { Self { width: BALL, height: BALL } }
}

impl WindowSize {
    fn validate(self) -> Result<Self, String> {
        if !self.width.is_finite() || !self.height.is_finite()
            || self.width < BALL || self.width > CAPSULE_WIDTH || self.height != BALL {
            return Err("Invalid collapsed window geometry".into());
        }
        Ok(self)
    }
}

fn collapsed_size(state: &ShellState, geometry: Option<WindowSize>) -> Result<WindowSize, String> {
    let mut size = state.collapsed.lock().map_err(|e| e.to_string())?;
    if let Some(value) = geometry { *size = value.validate()?; }
    Ok(*size)
}

fn panel_size(capture: bool) -> WindowSize {
    WindowSize { width: PANEL_WIDTH, height: if capture { CAPTURE_HEIGHT } else { PANEL_HEIGHT } }
}

fn clamp_axis(position: i32, start: i32, extent: u32, length: f64, scale: f64) -> i32 {
    position.clamp(start, (start + extent as i32 - (length * scale).round() as i32).max(start))
}

#[derive(Clone, Copy)]
struct NormalBounds { left: i32, top: i32, width: f64, height: f64, offset: (f64, f64) }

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
pub fn shell_ready(app: AppHandle, saved: Option<SavedPosition>, geometry: Option<WindowSize>) -> Result<(), String> {
    let w = window(&app)?;
    let state = app.state::<ShellState>();
    let collapsed = collapsed_size(&state, geometry)?;
    state.expanded.store(false, SeqCst);
    state.capture.store(false, SeqCst);
    state.transitioning.store(false, SeqCst);
    state.ghost.store(false, SeqCst);
    *state.normal_bounds.lock().map_err(|e| e.to_string())? = None;
    *state.offset.lock().map_err(|e| e.to_string())? = (0.0, 0.0);
    let _ = app.emit("ghost-changed", false);
    w.set_ignore_cursor_events(false).map_err(|e| e.to_string())?;
    // Unsupported on Windows: this convenience must not prevent startup.
    let _ = w.set_visible_on_all_workspaces(false);
    #[cfg(target_os = "macos")]
    {
        let monitors = w.available_monitors().map_err(|e| e.to_string())?;
        let areas: Vec<_> = monitors.iter().map(|monitor| {
            let area = monitor.work_area();
            (work_area::Rect { x: area.position.x, y: area.position.y,
                width: area.size.width, height: area.size.height }, monitor.scale_factor())
        }).collect();
        let (bounds, scale) = if let Some(saved) = startup::saved_bounds(
            saved.map(|p| (p.x, p.y)), &areas, collapsed.width, collapsed.height,
        ) {
            saved
        } else {
            let monitor = w.current_monitor().map_err(|e| e.to_string())?
                .or(w.primary_monitor().map_err(|e| e.to_string())?).ok_or("No display available")?;
            let area = monitor.work_area();
            let scale = monitor.scale_factor();
            (work_area::initial_bounds(work_area::Rect {
                x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height,
            }, collapsed.width, collapsed.height, scale), scale)
        };
        // Tao queues Mac frame setters. Compute the complete target first: an
        // immediate outer_position() still reads the old centered window.
        w.set_size(LogicalSize::new(bounds.width as f64 / scale, bounds.height as f64 / scale)).map_err(|e| e.to_string())?;
        // Physical input would use the initial window's scale, which can differ
        // from the saved display. Its logical coordinates already identify the target.
        w.set_position(LogicalPosition::new(bounds.x as f64 / scale, bounds.y as f64 / scale)).map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "macos"))]
    {
        w.set_size(LogicalSize::new(collapsed.width, collapsed.height)).map_err(|e| e.to_string())?;
        let monitors = w.available_monitors().map_err(|e| e.to_string())?;
        let valid = saved.and_then(|p| monitors.iter().find_map(|m| {
            let area = m.work_area();
            (p.x >= area.position.x && p.y >= area.position.y
                && p.x < area.position.x + area.size.width as i32
                && p.y < area.position.y + area.size.height as i32).then(|| SavedPosition {
                    x: clamp_axis(p.x, area.position.x, area.size.width, collapsed.width, m.scale_factor()),
                    y: clamp_axis(p.y, area.position.y, area.size.height, collapsed.height, m.scale_factor()),
                })
        }));
        if let Some(p) = valid {
            w.set_position(PhysicalPosition::new(p.x, p.y)).map_err(|e| e.to_string())?;
        } else {
            w.move_window(Position::RightCenter).map_err(|e| e.to_string())?;
            let p = w.outer_position().map_err(|e| e.to_string())?;
            let scale = w.scale_factor().map_err(|e| e.to_string())?;
            w.set_position(PhysicalPosition::new(p.x - (24.0 * scale) as i32, p.y)).map_err(|e| e.to_string())?;
        }
        if let Some(monitor) = w.current_monitor().map_err(|e| e.to_string())? {
            let area = monitor.work_area();
            let scale = w.scale_factor().map_err(|e| e.to_string())?;
            let width = collapsed.width.min(area.size.width as f64 / scale);
            let height = collapsed.height.min(area.size.height as f64 / scale);
            let p = w.outer_position().map_err(|e| e.to_string())?;
            w.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
            w.set_position(PhysicalPosition::new(
                clamp_axis(p.x, area.position.x, area.size.width, width, scale),
                clamp_axis(p.y, area.position.y, area.size.height, height, scale),
            )).map_err(|e| e.to_string())?;
        }
    }
    let hidden = hidden_flag(&app).map(|p| p.exists()).unwrap_or(false);
    state.hidden.store(hidden, SeqCst);
    if hidden || crate::minimize::is_minimized(&app) { w.hide().map_err(|e| e.to_string())?; }
    else if crate::login_launch() { login_window::show(&w)?; }
    else { w.show().map_err(|e| e.to_string())?; }
    // Mac bounds are already fitted; its watcher observes the applied frame later.
    #[cfg(not(target_os = "macos"))]
    work_area_watch::constrain(&w)?;
    work_area_watch::start(&app);
    Ok(())
}

/// Native move/resize events coalesce into a work-area check after dragging.
pub fn geometry_changed(app: &AppHandle) {
    app.state::<ShellState>().work_area.changed();
}

/// Plan geometry before resizing so the page can anchor its ball to the host edges.
#[tauri::command]
pub fn plan_shell(app: AppHandle, expanded: bool, geometry: Option<WindowSize>, capture: Option<bool>) -> Result<Geometry, String> {
    let w = window(&app)?;
    let state = app.state::<ShellState>();
    let collapsed = collapsed_size(&state, geometry)?;
    state.transitioning.store(true, SeqCst);
    let result = (|| {
        let scale = w.scale_factor().map_err(|e| e.to_string())?;
        if expanded {
            let p = w.outer_position().map_err(|e| e.to_string())?;
            let monitor = w.current_monitor().map_err(|e| e.to_string())?
                .or(w.primary_monitor().map_err(|e| e.to_string())?)
                .ok_or("No display available")?;
            let area = monitor.work_area();
            let panel = panel_size(capture.unwrap_or(false));
            let width = panel.width.min(area.size.width as f64 / scale);
            let height = panel.height.min(area.size.height as f64 / scale);
            let bx = clamp_axis(p.x, area.position.x, area.size.width, collapsed.width, scale);
            let by = clamp_axis(p.y, area.position.y, area.size.height, collapsed.height, scale);
            let left = clamp_axis(bx, area.position.x, area.size.width, width, scale);
            let top = clamp_axis(by, area.position.y, area.size.height, height, scale);
            let x = (bx - left) as f64 / scale;
            let y = (by - top) as f64 / scale;
            *state.offset.lock().map_err(|e| e.to_string())? = (x, y);
            *state.planned.lock().map_err(|e| e.to_string())? = Some((left, top, width, height));
            Ok(Geometry { x, y, width, height })
        } else {
            let size = w.inner_size().map_err(|e| e.to_string())?;
            let width = size.width as f64 / scale;
            let height = size.height as f64 / scale;
            let mut offset = state.offset.lock().map_err(|e| e.to_string())?;
            *offset = (offset.0.clamp(0.0, (width - collapsed.width).max(0.0)), offset.1.clamp(0.0, (height - collapsed.height).max(0.0)));
            Ok(Geometry { x: offset.0, y: offset.1, width, height })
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
    if crate::minimize::is_minimized(&app) { Ok(()) }
    else { w.show().map_err(|e| e.to_string()) }
}

/// Shrink only after the surface reaches its ball shape, removing transparent hit area.
#[tauri::command]
pub fn finish_shell(app: AppHandle, expanded: bool, geometry: Option<WindowSize>, capture: Option<bool>) -> Result<SavedPosition, String> {
    let w = window(&app)?;
    let state = app.state::<ShellState>();
    let collapsed = collapsed_size(&state, geometry)?;
    let result = (|| {
        if !expanded {
            let scale = w.scale_factor().map_err(|e| e.to_string())?;
            let p = w.outer_position().map_err(|e| e.to_string())?;
            let (x, y) = if state.expanded.load(SeqCst) { *state.offset.lock().map_err(|e| e.to_string())? } else { (0.0, 0.0) };
            let monitor = w.current_monitor().map_err(|e| e.to_string())?
                .or(w.primary_monitor().map_err(|e| e.to_string())?).ok_or("No display available")?;
            let area = monitor.work_area();
            let width = collapsed.width.min(area.size.width as f64 / scale);
            let height = collapsed.height.min(area.size.height as f64 / scale);
            // 276 is the login offer, distinct from the 280-wide timer.
            let left = state.login_anchor.lock().map_err(|err| err.to_string())?.left(
                p.x + (x * scale).round() as i32, collapsed.width == 276.0,
                |origin| clamp_axis(origin, area.position.x, area.size.width, width, scale),
            );
            let top = clamp_axis(p.y + (y * scale).round() as i32, area.position.y, area.size.height, height, scale);
            w.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
            w.set_position(PhysicalPosition::new(left, top)).map_err(|e| e.to_string())?;
            *state.offset.lock().map_err(|e| e.to_string())? = (0.0, 0.0);
            if state.hidden.load(SeqCst) || crate::minimize::is_minimized(&app) { login_window::hide(&w)?; }
        } else if !crate::minimize::is_minimized(&app) {
            w.set_focus().map_err(|e| e.to_string())?;
        }
        state.expanded.store(expanded, SeqCst);
        state.capture.store(expanded && capture.unwrap_or(false), SeqCst);
        let p = w.outer_position().map_err(|e| e.to_string())?;
        Ok(SavedPosition { x: p.x, y: p.y })
    })();
    state.transitioning.store(false, SeqCst);
    result.and_then(|_| {
        work_area_watch::constrain(&w)?;
        let p = w.outer_position().map_err(|e| e.to_string())?;
        Ok(SavedPosition { x: p.x, y: p.y })
    })
}

#[tauri::command]
pub fn set_always_on_top(app: AppHandle, enabled: bool) -> Result<(), String> {
    window(&app)?.set_always_on_top(enabled).map_err(|e| e.to_string())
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

/// Resize the ghost surface to its measured content, or restore its normal bounds.
/// The frontend serializes this with morphing and passes None when leaving ghost mode.
#[tauri::command]
pub fn fit_ghost(app: AppHandle, height: Option<f64>) -> Result<Option<Geometry>, String> {
    let state = app.state::<ShellState>();
    if !state.expanded.load(SeqCst) || state.transitioning.load(SeqCst) { return Ok(None); }
    if height.map(|h| !h.is_finite() || h <= 0.0).unwrap_or(false) { return Err("Invalid ghost height".into()); }
    let w = window(&app)?;
    let scale = w.scale_factor().map_err(|e| e.to_string())?;
    let size = w.inner_size().map_err(|e| e.to_string())?;
    let position = w.outer_position().map_err(|e| e.to_string())?;
    let mut normal = state.normal_bounds.lock().map_err(|e| e.to_string())?;
    if height.is_some() && normal.is_none() {
        *normal = Some(NormalBounds {
            left: position.x, top: position.y,
            width: size.width as f64 / scale, height: size.height as f64 / scale,
            offset: *state.offset.lock().map_err(|e| e.to_string())?,
        });
    }
    let Some(saved) = *normal else { return Ok(None); };
    let monitor = w.current_monitor().map_err(|e| e.to_string())?
        .or(w.primary_monitor().map_err(|e| e.to_string())?)
        .ok_or("No display available")?;
    let area = monitor.work_area();
    let width = saved.width.min(area.size.width as f64 / scale);
    let fitted_height = height.unwrap_or(saved.height).max(BALL).min(area.size.height as f64 / scale);
    let physical_width = (width * scale).round() as i32;
    let physical_height = (fitted_height * scale).round() as i32;
    let (left, top) = if height.is_some() { (position.x, position.y) } else { (saved.left, saved.top) };
    let left = left.clamp(area.position.x, (area.position.x + area.size.width as i32 - physical_width).max(area.position.x));
    let top = top.clamp(area.position.y, (area.position.y + area.size.height as i32 - physical_height).max(area.position.y));
    // Avoid a resize-event loop when the page remeasures after our own window resize.
    if size.width as i32 != physical_width || size.height as i32 != physical_height {
        w.set_size(LogicalSize::new(width, fitted_height)).map_err(|e| e.to_string())?;
    }
    if position.x != left || position.y != top {
        w.set_position(PhysicalPosition::new(left, top)).map_err(|e| e.to_string())?;
    }
    if height.is_none() {
        let collapsed = collapsed_size(&state, None)?;
        *state.offset.lock().map_err(|e| e.to_string())? = (
            saved.offset.0.clamp(0.0, (width - collapsed.width).max(0.0)),
            saved.offset.1.clamp(0.0, (fitted_height - collapsed.height).max(0.0)),
        );
        *normal = None;
    }
    let (x, y) = *state.offset.lock().map_err(|e| e.to_string())?;
    Ok(Some(Geometry { x, y, width, height: fitted_height }))
}

/// A second launch reveals the existing app without toggling it closed or reloading data.
pub fn reveal(app: &AppHandle) {
    let state = app.state::<ShellState>();
    if crate::minimize::is_minimized(app) { let _ = crate::minimize::set_minimized(app.clone(), false); }
    state.hidden.store(false, SeqCst);
    if let Some(flag) = hidden_flag(app) { let _ = std::fs::remove_file(flag); }
    if state.ghost.load(SeqCst) { let _ = set_ghost(app.clone(), false); }
    if let Ok(w) = window(app) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
    request(app, true);
}

fn toggle_target(expanded: bool, capture: bool) -> bool { capture || !expanded }

/// Tray and keyboard use the same morph request as clicking the ball.
pub fn toggle(app: &AppHandle) {
    if crate::minimize::is_minimized(app) { request(app, true); return; }
    let state = app.state::<ShellState>();
    if state.ghost.load(SeqCst) {
        let _ = set_ghost(app.clone(), false);
        if let Ok(w) = window(app) {
            #[cfg(target_os = "windows")]
            if crate::login_launch() { let _ = w.show(); }
            let _ = w.set_focus();
        }
        return;
    }
    if state.transitioning.load(SeqCst) { return; }
    let recently_collapsed = state.last_auto_hide.lock().ok().and_then(|t| *t)
        .map(|t| t.elapsed() < Duration::from_millis(250)).unwrap_or(false);
    if !recently_collapsed { request(app, toggle_target(state.expanded.load(SeqCst), state.capture.load(SeqCst))); }
}

pub fn blur(app: &AppHandle) {
    if crate::minimize::is_minimized(app) { return; }
    let state = app.state::<ShellState>();
    let capture = state.capture.load(SeqCst);
    // A native input-method panel can take window focus while TodoBall remains
    // the foreground app. Keep capture open in that case; never change OS focus.
    if capture && crate::capture::owns_focus() { return; }
    if state.expanded.load(SeqCst) && !state.transitioning.load(SeqCst)
        && (capture || !state.pinned.load(SeqCst)) && !state.ghost.load(SeqCst) {
        if capture { crate::capture::abandon(app); }
        if let Ok(mut t) = state.last_auto_hide.lock() { *t = Some(Instant::now()); }
        request(app, false);
    }
}

pub fn toggle_visible(app: &AppHandle) {
    if crate::minimize::is_minimized(app) { request(app, true); return; }
    let state = app.state::<ShellState>();
    let hidden = !state.hidden.load(SeqCst);
    state.hidden.store(hidden, SeqCst);
    if !state.expanded.load(SeqCst) && !state.transitioning.load(SeqCst) {
        let applied = window(app).and_then(|w| {
            if hidden { login_window::hide(&w) } else { w.show().map_err(|e| e.to_string()) }
        });
        if applied.is_err() {
            state.hidden.store(!hidden, SeqCst);
            return;
        }
    }
    if let Some(flag) = hidden_flag(app) {
        if hidden {
            let _ = std::fs::create_dir_all(flag.parent().unwrap_or(&flag));
            let _ = std::fs::write(flag, "");
        } else { let _ = std::fs::remove_file(flag); }
    }
}

#[cfg(test)]
mod geometry_tests {
    use super::{clamp_axis, collapsed_size, panel_size, toggle_target, ShellState, WindowSize};

    #[test]
    fn toggle_opens_the_full_card_from_capture_instead_of_collapsing_it() {
        assert!(toggle_target(false, false), "a ball opens the full card");
        assert!(!toggle_target(true, false), "the full card still collapses");
        assert!(toggle_target(true, true), "quick capture switches to the full card");
    }

    #[test]
    fn capture_geometry_does_not_replace_regular_panel_or_collapsed_geometry() {
        let capture = panel_size(true);
        let panel = panel_size(false);
        assert_eq!((capture.width, capture.height), (360.0, 80.0));
        assert_eq!((panel.width, panel.height), (360.0, 620.0));
        assert_eq!(collapsed_size(&ShellState::default(), None).unwrap().height, 56.0);
    }

    #[test]
    fn capsule_clamps_to_the_work_area_at_each_display_scale() {
        assert_eq!(clamp_axis(1384, 0, 1440, 280.0, 1.0), 1160);
        assert_eq!(clamp_axis(2768, 0, 2880, 280.0, 2.0), 2320);
        assert_eq!(clamp_axis(-20, -1440, 1440, 280.0, 1.0), -280);
        assert_eq!(clamp_axis(-2000, -1440, 1440, 280.0, 1.0), -1440);
        assert_eq!(clamp_axis(20, 0, 200, 280.0, 1.0), 0);
    }

    #[test]
    fn optional_geometry_keeps_old_callers_and_rejects_invalid_runtime_dimensions() {
        let state = ShellState::default();
        assert_eq!(collapsed_size(&state, None).unwrap().width, 56.0);
        let capsule = WindowSize { width: 280.0, height: 56.0 };
        assert_eq!(collapsed_size(&state, Some(capsule)).unwrap().width, 280.0);
        assert_eq!(collapsed_size(&state, None).unwrap().width, 280.0);
        for width in [f64::NAN, f64::INFINITY, 0.0, 281.0] {
            assert!(collapsed_size(&state, Some(WindowSize { width, height: 56.0 })).is_err());
        }
        assert!(collapsed_size(&state, Some(WindowSize { width: 56.0, height: 100.0 })).is_err());
        assert_eq!(collapsed_size(&state, None).unwrap().width, 280.0);
    }
}
