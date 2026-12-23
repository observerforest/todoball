//! On a login launch, order the existing window without making it key.
use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
fn show_native(window: &WebviewWindow, command: i32) -> Result<(), String> {
    #[link(name = "user32")]
    extern "system" { fn ShowWindow(window: *mut std::ffi::c_void, command: i32) -> i32; }
    let handle = window.hwnd().map_err(|err| err.to_string())?;
    unsafe { ShowWindow(handle.0 as _, command); }
    Ok(())
}

pub(super) fn show(window: &WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        // shell_ready is a synchronous main-thread command. This bridge also
        // checks the main thread before sending orderFront: to the NSWindow.
        extern "C" { fn todoball_capture_restore_companion(window: *mut std::ffi::c_void); }
        let pointer = window.ns_window().map_err(|err| err.to_string())?;
        unsafe { todoball_capture_restore_companion(pointer); }
    }
    #[cfg(target_os = "windows")]
    {
        const SW_SHOWNOACTIVATE: i32 = 4;
        show_native(window, SW_SHOWNOACTIVATE)?;
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    window.show().map_err(|err| err.to_string())?;
    if window.is_visible().map_err(|err| err.to_string())? { Ok(()) }
    else { Err("Login window unavailable".to_owned()) }
}

// SW_SHOWNOACTIVATE bypasses Tao's visibility flag. A first hide can
// therefore be a no-op. Keep Tao hidden and reconcile only that mismatch.
pub(crate) fn hide(window: &WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|err| err.to_string())?;
    #[cfg(target_os = "windows")]
    if crate::login_launch() {
        const SW_HIDE: i32 = 0;
        confirm_hidden(
            || window.is_visible().map_err(|err| err.to_string()),
            || show_native(window, SW_HIDE),
        )?;
    }
    Ok(())
}

#[cfg(any(target_os = "windows", test))]
fn confirm_hidden(visible: impl Fn() -> Result<bool, String>, hide_native: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    if !visible()? { return Ok(()); }
    hide_native()?;
    if visible()? { Err("Window is still visible".to_owned()) } else { Ok(()) }
}

#[cfg(test)]
mod tests {
    use super::confirm_hidden;
    use std::cell::Cell;

    #[test]
    fn reconcile_first_native_show_only_if_framework_hide_did_not_work() {
        let visible = Cell::new(true);
        confirm_hidden(|| Ok(visible.get()), || { visible.set(false); Ok(()) }).unwrap();
        assert!(!visible.get());
        confirm_hidden(|| Ok(false), || panic!("already hidden")).unwrap();
        assert!(confirm_hidden(|| Ok(true), || Ok(())).is_err());
    }
}
