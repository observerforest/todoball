//! Temporary visibility for the independent input window, never the ordinary ball/card.
use tauri::WebviewWindow;

pub struct Presentation {
    #[cfg(target_os = "macos")]
    handle: usize,
    #[cfg(not(target_os = "macos"))]
    window: WebviewWindow,
    #[cfg(not(target_os = "macos"))]
    was_on_top: bool,
}

#[cfg(target_os = "macos")]
extern "C" {
    fn todoball_capture_present(window: *mut std::ffi::c_void) -> usize;
    fn todoball_capture_restore_presentation(state: usize);
}

impl Presentation {
    /// Called on the main thread before the capture surface is shown or focused.
    pub fn begin(window: &WebviewWindow) -> Result<Self, String> {
        #[cfg(target_os = "macos")]
        {
            let pointer = window.ns_window().map_err(|error| error.to_string())?;
            let handle = unsafe { todoball_capture_present(pointer) };
            if handle == 0 { return Err("Capture presentation unavailable".into()); }
            Ok(Self { handle })
        }
        #[cfg(not(target_os = "macos"))]
        {
            let was_on_top = window.is_always_on_top().map_err(|error| error.to_string())?;
            window.set_always_on_top(true).map_err(|error| error.to_string())?;
            Ok(Self { window: window.clone(), was_on_top })
        }
    }

    /// Restore once after focus return, including dismissal without an external target.
    pub fn restore(self) {
        #[cfg(target_os = "macos")]
        unsafe { todoball_capture_restore_presentation(self.handle); }
        #[cfg(not(target_os = "macos"))]
        if let Err(error) = self.window.set_always_on_top(self.was_on_top) {
            eprintln!("Could not restore capture window level: {error}");
        }
    }
}
