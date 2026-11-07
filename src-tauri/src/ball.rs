//! The floating ball: a small always-on-top round window on the desktop.
//! Click it to open the panel next to it; drag it anywhere.

use std::path::PathBuf;

use tauri::{AppHandle, Manager, PhysicalPosition, WebviewWindow};
use tauri_plugin_positioner::{Position, WindowExt};

pub const LABEL: &str = "ball";

pub fn window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

pub fn is_shown(app: &AppHandle) -> bool {
    window(app).and_then(|w| w.is_visible().ok()).unwrap_or(false)
}

/// Whether the ball is hidden is remembered in a small marker file.
fn hidden_flag(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("ball-hidden"))
}

pub fn init(app: &AppHandle) {
    let Some(w) = window(app) else { return };
    let _ = w.set_visible_on_all_workspaces(true);
    let hidden = hidden_flag(app).map(|p| p.exists()).unwrap_or(false);
    if !hidden {
        let _ = w.show();
    }
}

pub fn toggle_visible(app: &AppHandle) {
    let Some(w) = window(app) else { return };
    let show = !is_shown(app);
    let _ = if show { w.show() } else { w.hide() };
    if let Some(flag) = hidden_flag(app) {
        if show {
            let _ = std::fs::remove_file(flag);
        } else {
            let _ = std::fs::create_dir_all(flag.parent().unwrap_or(&flag));
            let _ = std::fs::write(flag, "");
        }
    }
}

/// First launch: put the ball near the right edge, a bit above the middle.
#[tauri::command]
pub fn ball_default_position(app: AppHandle) {
    let Some(w) = window(&app) else { return };
    let _ = w.move_window(Position::RightCenter);
    if let (Ok(p), Ok(scale)) = (w.outer_position(), w.scale_factor()) {
        let inset = (24.0 * scale) as i32;
        let _ = w.set_position(PhysicalPosition::new(p.x - inset, p.y - (120.0 * scale) as i32));
    }
}

/// Where to put the panel so it opens right next to the ball and stays on screen.
pub fn panel_position(app: &AppHandle, panel: &WebviewWindow) -> Option<PhysicalPosition<i32>> {
    let ball = window(app)?;
    let bp = ball.outer_position().ok()?;
    let bs = ball.outer_size().ok()?;
    let ps = panel.outer_size().ok()?;
    let mon = ball.current_monitor().ok()??;
    let (mx, my) = (mon.position().x, mon.position().y);
    let (mw, mh) = (mon.size().width as i32, mon.size().height as i32);
    let (bw, pw, ph) = (bs.width as i32, ps.width as i32, ps.height as i32);

    // Ball on the right half → panel opens to its left; otherwise to its right.
    let x = if bp.x + bw / 2 > mx + mw / 2 { bp.x - pw } else { bp.x + bw };
    // Top of the panel level with the ball, moved up if it would run off the bottom.
    let y = bp.y.min(my + mh - ph);

    Some(PhysicalPosition::new(x.clamp(mx, mx + mw - pw), y.max(my)))
}
