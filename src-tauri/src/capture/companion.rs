//! Hide the ordinary ball/card only while the independent input is visible.
use tauri::{AppHandle, Manager, WebviewWindow};
#[cfg(any(target_os = "windows", test))]
#[path = "companion_windows.rs"]
mod windows;

#[derive(Clone)]
pub struct Companion(Option<WebviewWindow>);

impl Companion {
    /// Snapshot ownership before any mutation so failed hide/restore can be retried.
    pub fn prepare(app: &AppHandle) -> Result<Self, String> {
        let Some(window) = app.get_webview_window("main") else { return Ok(Self(None)); };
        if !window.is_visible().map_err(|error| error.to_string())? { return Ok(Self(None)); }
        #[cfg(target_os = "windows")]
        {
            let handle = window.hwnd().map_err(|error| error.to_string())?;
            if !windows::NativeWindow(handle.0 as _).available()? { return Ok(Self(None)); }
        }
        Ok(Self(Some(window)))
    }

    pub fn hide(&self) -> Result<(), String> {
        let Some(window) = &self.0 else { return Ok(()); };
        #[cfg(target_os = "windows")]
        {
            let handle = window.hwnd().map_err(|error| error.to_string())?;
            windows::NativeWindow(handle.0 as _).hide().map(|_| ())
        }
        #[cfg(not(target_os = "windows"))]
        {
            super::visibility::hide_confirmed(
                || window.hide().map_err(|error| error.to_string()),
                || window.is_visible().map_err(|error| error.to_string()),
            )
        }
    }

    pub fn restore(&self) -> Result<(), String> {
        let Some(window) = &self.0 else { return Ok(()); };
        // Showing through Tauri makes the window key on macOS. Restore ordering
        // without activating TodoBall or switching away from the user's Space.
        #[cfg(target_os = "macos")]
        {
            let pointer = window.ns_window().map_err(|error| error.to_string())?;
            unsafe { todoball_capture_restore_companion(pointer); }
            if window.is_visible().map_err(|error| error.to_string())? { Ok(()) } else { Err("capture_companion_restore_incomplete".into()) }
        }
        #[cfg(target_os = "windows")]
        {
            let handle = window.hwnd().map_err(|error| error.to_string())?;
            windows::NativeWindow(handle.0 as _).restore()
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        window.show().map_err(|error| error.to_string())
    }
}

#[cfg(target_os = "macos")]
extern "C" { fn todoball_capture_restore_companion(window: *mut std::ffi::c_void); }
