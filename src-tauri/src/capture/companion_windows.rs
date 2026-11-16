//! Temporarily cloak our own companion window without changing Tao visibility or focus.
trait CloakApi {
    fn state(&self) -> Result<u32, String>;
    fn set(&self, hidden: bool) -> Result<(), String>;
}

fn hide(api: &impl CloakApi) -> Result<bool, String> {
    // Shell/inherited cloaks (e.g. another virtual desktop) belong to the OS.
    if api.state()? != 0 { return Ok(false); }
    api.set(true)?;
    match api.state() {
        Ok(state) if state & 1 != 0 => Ok(true),
        result => {
            let _ = api.set(false);
            Err(result.err().unwrap_or_else(|| "capture_companion_hide_incomplete".into()))
        }
    }
}

fn restore(api: &impl CloakApi) -> Result<(), String> {
    api.set(false)?;
    // The OS can cloak this window on another desktop while capture is open.
    // Only our APP bit belongs to this operation; leave SHELL/INHERITED alone.
    if api.state()? & 1 != 0 { return Err("capture_companion_restore_incomplete".into()); }
    Ok(())
}

#[cfg(target_os = "windows")]
pub struct NativeWindow(pub *mut std::ffi::c_void);

#[cfg(target_os = "windows")]
impl CloakApi for NativeWindow {
    fn state(&self) -> Result<u32, String> {
        let mut state = 0u32;
        let result = unsafe { DwmGetWindowAttribute(self.0, 14, &mut state as *mut u32 as _, 4) }; // DWMWA_CLOAKED
        if result < 0 { Err(format!("capture_companion_state:{result:#x}")) } else { Ok(state) }
    }
    fn set(&self, hidden: bool) -> Result<(), String> {
        let value = i32::from(hidden);
        let result = unsafe { DwmSetWindowAttribute(self.0, 13, &value as *const i32 as _, 4) }; // DWMWA_CLOAK
        if result < 0 { Err(format!("capture_companion_cloak:{result:#x}")) } else { Ok(()) }
    }
}

#[cfg(target_os = "windows")]
impl NativeWindow {
    pub fn available(&self) -> Result<bool, String> { Ok(self.state()? == 0) }
    pub fn hide(&self) -> Result<bool, String> { hide(self) }
    pub fn restore(&self) -> Result<(), String> { restore(self) }
}

#[cfg(target_os = "windows")]
#[link(name = "dwmapi")]
extern "system" {
    fn DwmGetWindowAttribute(window: *mut std::ffi::c_void, attribute: u32, value: *mut std::ffi::c_void, size: u32) -> i32;
    fn DwmSetWindowAttribute(window: *mut std::ffi::c_void, attribute: u32, value: *const std::ffi::c_void, size: u32) -> i32;
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    struct Fake { state: Cell<u32>, applies: bool, writes: RefCell<Vec<bool>> }
    impl CloakApi for Fake {
        fn state(&self) -> Result<u32, String> { Ok(self.state.get()) }
        fn set(&self, hidden: bool) -> Result<(), String> {
            self.writes.borrow_mut().push(hidden);
            if self.applies { self.state.set((self.state.get() & !1) | u32::from(hidden)); }
            Ok(())
        }
    }
    fn fake(state: u32, applies: bool) -> Fake { Fake { state: Cell::new(state), applies, writes: RefCell::new(vec![]) } }
    #[test]
    fn two_capture_sessions_hide_and_restore_without_altering_framework_visibility() {
        let window = fake(0, true);
        for _ in 0..2 {
            assert!(hide(&window).unwrap());
            assert_eq!(window.state.get(), 1);
            restore(&window).unwrap();
            assert_eq!(window.state.get(), 0);
        }
        assert_eq!(*window.writes.borrow(), vec![true, false, true, false]);
    }
    #[test]
    fn an_already_cloaked_companion_is_not_owned_or_restored_by_capture() {
        for reason in [1, 2, 4, 3] {
            let window = fake(reason, true);
            assert!(!hide(&window).unwrap());
            assert!(window.writes.borrow().is_empty());
        }
    }
    #[test]
    fn failure_to_confirm_concealment_rolls_back_before_presenting_capture() {
        let window = fake(0, false);
        assert_eq!(hide(&window), Err("capture_companion_hide_incomplete".into()));
        assert_eq!(*window.writes.borrow(), vec![true, false]);
    }
    #[test]
    fn restore_only_removes_our_bit_and_a_failure_can_be_retried() {
        let window = fake(0, true);
        assert!(hide(&window).unwrap());
        window.state.set(3); // Shell has cloaked it on another desktop meanwhile.
        restore(&window).unwrap();
        assert_eq!(window.state.get(), 2);
        let failing = fake(1, false);
        assert_eq!(restore(&failing), Err("capture_companion_restore_incomplete".into()));
        failing.state.set(0); // Simulate the OS finally completing recovery.
        assert!(restore(&failing).is_ok());
    }
}

#[cfg(all(test, target_os = "windows"))]
mod native_tests {
    use super::*;
    use std::ffi::c_void;
    #[link(name = "user32")]
    extern "system" {
        fn CreateWindowExW(ex: u32, class: *const u16, name: *const u16, style: u32, x: i32, y: i32, width: i32, height: i32, parent: *mut c_void, menu: *mut c_void, instance: *mut c_void, parameter: *mut c_void) -> *mut c_void;
        fn DestroyWindow(window: *mut c_void) -> i32;
        fn ShowWindow(window: *mut c_void, command: i32) -> i32;
        fn IsWindowVisible(window: *mut c_void) -> i32;
        fn GetForegroundWindow() -> *mut c_void;
    }
    #[link(name = "dwmapi")]
    extern "system" { fn DwmIsCompositionEnabled(enabled: *mut i32) -> i32; }
    struct TestWindow(*mut c_void);
    impl Drop for TestWindow { fn drop(&mut self) { unsafe { DestroyWindow(self.0); } } }

    #[test]
    fn real_cloak_keeps_native_visibility_and_foreground_across_two_sessions() {
        let mut enabled = 0;
        assert!(unsafe { DwmIsCompositionEnabled(&mut enabled) } >= 0);
        if enabled == 0 { eprintln!("SKIP native capture cloak: this CI desktop has no DWM composition"); return; }
        let class: Vec<u16> = "STATIC\0".encode_utf16().collect();
        let name: Vec<u16> = "TodoBall synthetic capture test\0".encode_utf16().collect();
        let foreground = unsafe { GetForegroundWindow() };
        // A tiny offscreen, non-activating, owned test window. No app, files or user data.
        let window = TestWindow(unsafe { CreateWindowExW(0x08000080, class.as_ptr(), name.as_ptr(), 0x80000000,
            -10000, -10000, 40, 40, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut()) });
        assert!(!window.0.is_null());
        unsafe { ShowWindow(window.0, 4); }
        let api = NativeWindow(window.0);
        for _ in 0..2 {
            assert!(api.available().unwrap());
            assert!(api.hide().unwrap());
            assert_ne!(unsafe { IsWindowVisible(window.0) }, 0, "cloak must not alter WS_VISIBLE");
            assert_eq!(unsafe { GetForegroundWindow() }, foreground);
            api.restore().unwrap();
            assert_ne!(unsafe { IsWindowVisible(window.0) }, 0);
            assert_eq!(unsafe { GetForegroundWindow() }, foreground);
        }
        println!("Native capture cloak: two sessions, visibility and foreground verified");
    }
}
