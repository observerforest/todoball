//! AppKit owns the retained target; this module is called only on the main thread.
pub struct Target(usize);

extern "C" {
    fn todoball_capture_target() -> usize;
    fn todoball_capture_owns_focus() -> bool;
    fn todoball_capture_finish(target: usize, restore: bool) -> bool;
}

pub fn acquire() -> Option<Target> {
    let value = unsafe { todoball_capture_target() };
    (value != 0).then_some(Target(value))
}

pub fn owns_focus() -> bool { unsafe { todoball_capture_owns_focus() } }

pub fn finish(target: Target, restore: bool) -> bool {
    unsafe { todoball_capture_finish(target.0, restore) }
}
