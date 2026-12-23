use super::{Check, Status};

#[cfg(target_os = "windows")]
#[path = "registry.rs"]
mod registry;
#[cfg(target_os = "windows")]
pub(super) use registry::Run;

fn command(exe: &str) -> Check<String> {
    if !exe.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        || exe.get(1..3) != Some(":\\") || !exe.ends_with(r"\todoball.exe")
        || exe[3..].contains([':', '/', '"']) || exe.chars().any(char::is_control)
        || exe[3..].split('\\').any(|s| s.is_empty() || s.ends_with(['.', ' '])) {
        return Err(Status::Unavailable);
    }
    let command = format!(r#""{exe}" --launch-at-login"#);
    if command.encode_utf16().count() >= 260 { return Err(Status::Unavailable); }
    Ok(command)
}

fn wide_bytes(command: &str) -> Vec<u8> {
    command.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect()
}

fn owned(command: &str, is_string: bool, bytes: &[u8]) -> Check<()> {
    if !is_string || bytes != wide_bytes(command) { return Err(Status::Conflict); }
    Ok(())
}

// Only ERROR_FILE_NOT_FOUND on an explicit enable can create the missing leaf.
// If another process won the race, leave its key untouched.
fn writable_key<K>(enabled: bool, existing: std::io::Result<K>,
                   create: impl FnOnce() -> Check<(K, bool)>) -> Check<K> {
    match existing {
        Ok(key) => Ok(key),
        Err(error) if enabled && error.raw_os_error() == Some(2) => {
            let (key, created) = create()?;
            if !created { return Err(Status::Conflict); }
            Ok(key)
        }
        Err(_) => Err(Status::Unavailable),
    }
}

// Treat unrecognised StartupApproved data as unknown. Never clear an override.
fn blocked(binary: bool, bytes: &[u8]) -> Check<bool> {
    if !binary || bytes.len() != 12 { return Err(Status::Unavailable); }
    match bytes[..4] {
        [2 | 6, 0, 0, 0] if bytes[4..].iter().all(|&n| n == 0) => Ok(false),
        [3 | 7, 0, 0, 0] => Ok(true),
        _ => Err(Status::Unavailable),
    }
}

#[cfg(test)]
#[path = "windows_tests.rs"]
mod tests;
