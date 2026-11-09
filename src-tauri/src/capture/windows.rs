//! Bounded foreground-window handoff without hooks, injected input or system settings.
use std::ffi::c_void;
type Window = *mut c_void;

pub struct Target { window: usize, process: u32 }

#[link(name = "user32")]
extern "system" {
    fn GetForegroundWindow() -> Window;
    fn GetWindowThreadProcessId(window: Window, process: *mut u32) -> u32;
    fn IsWindow(window: Window) -> i32;
    fn SetForegroundWindow(window: Window) -> i32;
}
#[link(name = "kernel32")]
extern "system" { fn GetCurrentProcessId() -> u32; }

fn process(window: Window) -> Option<u32> {
    if window.is_null() { return None; }
    let mut id = 0;
    let thread = unsafe { GetWindowThreadProcessId(window, &mut id) };
    (thread != 0 && id != 0).then_some(id)
}

pub fn acquire() -> Option<Target> {
    let window = unsafe { GetForegroundWindow() };
    let id = process(window)?;
    if id == unsafe { GetCurrentProcessId() } { return None; }
    Some(Target { window: window as usize, process: id })
}

pub fn owns_focus() -> bool {
    process(unsafe { GetForegroundWindow() }) == Some(unsafe { GetCurrentProcessId() })
}

pub fn finish(target: Target, restore: bool) -> bool {
    let window = target.window as Window;
    if !restore || !owns_focus() || unsafe { IsWindow(window) } == 0
        || process(window) != Some(target.process) { return false; }
    // The OS can decline activation. Never attach input threads or retry to override it.
    unsafe { SetForegroundWindow(window) != 0 }
}
