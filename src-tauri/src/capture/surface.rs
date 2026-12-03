//! A reusable input-only webview. The ordinary ball/card is never moved or elevated.
use std::sync::atomic::Ordering::SeqCst;
use tauri::{AppHandle, Manager, LogicalSize, PhysicalPosition, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "quick-capture";

/// A pre-existing capture window can listen without Tauri event privileges or BroadcastChannel.
pub(crate) fn notify_task_change(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.eval("window.dispatchEvent(new Event('file-changed'))");
    }
}

pub fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    if let Some(window) = app.get_webview_window(LABEL) { return Ok(window); }
    let mut allowed_url = app.get_webview_window("main").ok_or("TodoBall window unavailable")?
        .url().map_err(|error| error.to_string())?;
    allowed_url.set_path("/capture.html"); allowed_url.set_query(None); allowed_url.set_fragment(None);
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("capture.html".into()))
        .title("TodoBall").inner_size(360.0, 80.0).resizable(false)
        .decorations(false).transparent(true).shadow(false).skip_taskbar(true)
        .visible(false).focused(false)
        .on_navigation(move |url| url == &allowed_url)
        .build().map_err(|error| error.to_string())?;
    Ok(window)
}

fn position(window: &WebviewWindow) {
    // Anchor near the ordinary ball without changing its geometry or Space.
    if let Some(main) = window.app_handle().get_webview_window("main") {
        if let (Ok(position), Ok(Some(monitor))) = (main.outer_position(), main.current_monitor()) {
            let area = monitor.work_area();
            let scale = monitor.scale_factor();
            let width = 360.0_f64.min(area.size.width as f64 / scale);
            let height = 80.0_f64.min(area.size.height as f64 / scale);
            let _ = window.set_size(LogicalSize::new(width, height));
            let right = (area.position.x + area.size.width as i32 - (width * scale) as i32).max(area.position.x);
            let bottom = (area.position.y + area.size.height as i32 - (height * scale) as i32).max(area.position.y);
            let _ = window.set_position(PhysicalPosition::new(position.x.clamp(area.position.x, right), position.y.clamp(area.position.y, bottom)));
        }
    }
}

/// Announce a session only after its page explicitly installed the listeners.
/// Nothing becomes visible until the page reports that it has activated it.
pub fn offer(app: &AppHandle, generation: u32) -> Result<(), String> {
    if super::ready_generation(app) != Some(generation) || !app.state::<super::CaptureState>().ready.load(SeqCst) { return Ok(()); }
    if let Some(window) = app.get_webview_window(LABEL) {
        // The input must already be read-only when the window is first presented.
        let detail = match crate::storage::Storage::required(app) {
            Err(reason) if reason == "data_directory_unavailable" =>
                format!("{{generation: {generation}, directoryUnavailable: true}}"),
            _ => generation.to_string(),
        };
        window.eval(format!("window.dispatchEvent(new CustomEvent('capture-request', {{detail: {detail}}}))"))
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn present(window: &WebviewWindow, generation: u32) -> Result<(), String> {
    if super::acknowledged_generation(window.app_handle()) != Some(generation) { return Ok(()); }
    position(window);
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())?;
    focus_input(window)
}

fn focus_input(window: &WebviewWindow) -> Result<(), String> {
    window.eval("document.querySelector('.capture-input')?.focus({preventScroll:true})")
        .map_err(|error| error.to_string())
}

pub fn focused(app: &AppHandle) {
    if super::acknowledged_generation(app).is_some() {
        if let Some(window) = app.get_webview_window(LABEL) { let _ = focus_input(&window); }
    }
}

pub fn blur(app: &AppHandle) {
    // Candidate windows from the input method may blur the webview while our app is still frontmost.
    if super::owns_focus() || !super::can_blur(app) { return; }
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.eval("window.dispatchEvent(new Event('capture-blur'))");
    }
}

pub fn dismiss(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        let _ = window.eval("window.dispatchEvent(new Event('capture-close'))");
    }
}
