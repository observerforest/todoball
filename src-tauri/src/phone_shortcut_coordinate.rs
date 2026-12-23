//! Coordinate a single replacement with the local File Provider.
use super::{Result, FAILED};
use std::{
    ffi::{c_char, c_void, CString},
    os::unix::ffi::OsStrExt,
    panic::{catch_unwind, AssertUnwindSafe},
    path::Path,
};

extern "C" {
    fn tb_coordinate_inbox(path: *const c_char, context: *mut c_void, access: extern "C" fn(*mut c_void));
}

struct Access<'a> {
    operation: Option<&'a mut dyn FnMut() -> Result<()>>,
    outcome: Result<()>,
}

extern "C" fn apply(context: *mut c_void) {
    // The existing Foundation bridge invokes this synchronously and only for
    // matching local files. Don't retry a replacement if called twice.
    let access = unsafe { &mut *context.cast::<Access<'_>>() };
    if let Some(operation) = access.operation.take() {
        access.outcome = catch_unwind(AssertUnwindSafe(operation)).unwrap_or(Err(FAILED));
    }
}

pub(super) fn write(path: &Path, operation: &mut dyn FnMut() -> Result<()>) -> Result<()> {
    let path = CString::new(path.as_os_str().as_bytes()).map_err(|_| FAILED)?;
    let mut access = Access { operation: Some(operation), outcome: Err(FAILED) };
    unsafe { tb_coordinate_inbox(path.as_ptr(), (&mut access as *mut Access<'_>).cast(), apply) };
    access.outcome
}
