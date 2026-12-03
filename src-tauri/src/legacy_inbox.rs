//! Acknowledge only complete lines from the exact legacy inbox the desktop imported.
use std::{
    fs::{self, File, OpenOptions},
    io::{Read, Write},
    path::Path,
    time::SystemTime,
};

const CHANGED: &str = "inbox_changed";
type Ack = Result<Option<SystemTime>, String>;

/// The renderer sends the acknowledged lines in source order, joined with LF.
/// Keep each other line, including its original terminator and any blank lines.
fn retained(expected: &str, processed: &str) -> Result<String, String> {
    if processed.is_empty() {
        return Err(CHANGED.into());
    }
    let mut acknowledged = processed.split('\n').peekable();
    let mut rest = String::new();
    for raw in expected.split_inclusive('\n') {
        let line = match raw.strip_suffix('\n') {
            Some(body) => body.strip_suffix('\r').unwrap_or(body),
            None => raw,
        };
        if acknowledged.peek() == Some(&line) {
            acknowledged.next();
        } else {
            rest.push_str(raw);
        }
    }
    if acknowledged.next().is_some() {
        return Err(CHANGED.into());
    }
    Ok(rest)
}

fn open_source(path: &Path) -> Result<File, String> {
    match fs::symlink_metadata(path.with_file_name(".inbox.txt.icloud")) {
        Ok(_) => return Err("file_not_ready".into()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.to_string()),
    }
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Reject existing and subsequent writers, while allowing our atomic rename.
        const FILE_SHARE_READ: u32 = 1;
        const FILE_SHARE_DELETE: u32 = 4;
        options.share_mode(FILE_SHARE_READ | FILE_SHARE_DELETE);
    }
    options.open(path).map_err(|error| error.to_string())
}

/// Enter platform file coordination before acquiring the task lock. A busy
/// phone sync must not hold up an unrelated desktop edit or MCP write.
pub(super) fn with_source(path: &Path, mut action: impl FnMut(&mut File) -> Ack) -> Ack {
    let mut access = || action(&mut open_source(path)?);
    #[cfg(target_os = "macos")]
    return coordinated::write(path, &mut access);
    #[cfg(not(target_os = "macos"))]
    access()
}

pub(super) fn acknowledge(path: &Path, file: &mut File, expected: &str, processed: &str) -> Ack {
    let rest = retained(expected, processed)?;
    let io_error = |error: std::io::Error| error.to_string();
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).map_err(io_error)?;
    if bytes != expected.as_bytes() {
        return Err(CHANGED.into());
    }

    let original_mode = file.metadata().map_err(io_error)?.permissions();
    #[cfg(windows)]
    if original_mode.readonly() {
        return Err(io_error(std::io::ErrorKind::PermissionDenied.into()));
    }
    let directory = path.parent().ok_or("inbox_unavailable")?;
    let mut output = tempfile::NamedTempFile::new_in(directory).map_err(io_error)?;
    output.write_all(rest.as_bytes()).map_err(io_error)?;
    output.as_file().set_permissions(original_mode).map_err(io_error)?;
    let modified = output.as_file().metadata().ok().and_then(|meta| meta.modified().ok());
    // Recheck the live pathname immediately before replacing it. This also
    // detects most interference by writers outside the platform coordination.
    if fs::read(path).map_err(io_error)? != expected.as_bytes() {
        return Err(CHANGED.into());
    }
    #[cfg(windows)]
    {
        // std supports replacing a target whose snapshot is still open for reading.
        // set_permissions above has already copied the inbox's file attributes.
        fs::rename(output.path(), path).map_err(io_error)?;
        output.disable_cleanup(true);
    }
    #[cfg(not(windows))]
    output.persist(path).map_err(|error| error.error.to_string())?;
    Ok(modified)
}

#[cfg(target_os = "macos")]
mod coordinated {
    use super::*;
    use std::{ffi::{c_char, c_void, CString}, os::unix::ffi::OsStrExt};

    extern "C" {
        fn tb_coordinate_inbox(path: *const c_char, context: *mut c_void, access: extern "C" fn(*mut c_void));
    }

    struct Access<'a> {
        operation: &'a mut dyn FnMut() -> Ack,
        outcome: Ack,
    }

    extern "C" fn apply(context: *mut c_void) {
        // Foundation invokes this synchronously on the thread that owns Access.
        let access = unsafe { &mut *context.cast::<Access<'_>>() };
        access.outcome = (access.operation)();
    }

    pub(super) fn write(path: &Path, operation: &mut dyn FnMut() -> Ack) -> Ack {
        let path = CString::new(path.as_os_str().as_bytes()).map_err(|error| error.to_string())?;
        let mut access = Access { operation, outcome: Err("file_not_ready".into()) };
        unsafe { tb_coordinate_inbox(path.as_ptr(), (&mut access as *mut Access<'_>).cast(), apply) };
        access.outcome
    }
}

#[cfg(test)]
#[path = "legacy_inbox_tests.rs"]
mod tests;
