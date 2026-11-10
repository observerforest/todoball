use super::validation::numeric_version;
use serde::Serialize;

#[derive(Serialize, Debug, PartialEq, Eq)]
pub struct FeedbackEnvironment {
    app_version: &'static str,
    os_name: &'static str,
    os_version: String,
}

/// Called only by the opt-in command, never by initialization or the submit path.
pub(super) fn read() -> Result<FeedbackEnvironment, &'static str> {
    from_version(os_name(), version().ok_or("environment_unavailable")?)
}

fn from_version(name: &'static str, version: String) -> Result<FeedbackEnvironment, &'static str> {
    if !["macOS", "Windows", "Linux"].contains(&name) || !numeric_version(&version) {
        return Err("environment_unavailable");
    }
    Ok(FeedbackEnvironment { app_version: env!("CARGO_PKG_VERSION"), os_name: name, os_version: version })
}

fn os_name() -> &'static str {
    match std::env::consts::OS {
        "macos" => "macOS", "windows" => "Windows", "linux" => "Linux", _ => "unsupported",
    }
}

#[cfg(target_os = "macos")]
fn version() -> Option<String> {
    use std::ffi::{c_char, c_int, c_void, CStr};
    extern "C" {
        fn sysctlbyname(name: *const c_char, oldp: *mut c_void, oldlenp: *mut usize, newp: *mut c_void, newlen: usize) -> c_int;
    }
    let mut buffer = [0u8; 32];
    let mut length = buffer.len();
    // A fixed, read-only system key. The buffer and size are valid for the complete call.
    let result = unsafe { sysctlbyname(c"kern.osproductversion".as_ptr(), buffer.as_mut_ptr().cast(), &mut length, std::ptr::null_mut(), 0) };
    if result != 0 || length == 0 || length > buffer.len() { return None; }
    CStr::from_bytes_until_nul(&buffer[..length]).ok()?.to_str().ok().map(str::to_owned)
}

#[cfg(target_os = "windows")]
fn version() -> Option<String> {
    #[repr(C)]
    struct OsVersionInfo {
        size: u32, major: u32, minor: u32, build: u32, platform: u32, service_pack: [u16; 128],
    }
    #[link(name = "ntdll")]
    extern "system" {
        fn RtlGetVersion(info: *mut OsVersionInfo) -> i32;
    }
    let mut info = OsVersionInfo { size: std::mem::size_of::<OsVersionInfo>() as u32,
        major: 0, minor: 0, build: 0, platform: 0, service_pack: [0; 128] };
    // RtlGetVersion writes only this correctly sized structure; no username or machine ID is queried.
    if unsafe { RtlGetVersion(&mut info) } != 0 { return None; }
    Some(format!("{}.{}.{}", info.major, info.minor, info.build))
}

#[cfg(target_os = "linux")]
fn version() -> Option<String> {
    // Linux reports the numeric kernel release, excluding any distribution or custom build suffix.
    let release = std::fs::read_to_string("/proc/sys/kernel/osrelease").ok()?;
    Some(release.chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect())
}

#[cfg(not(any(target_os = "macos", target_os = "windows", target_os = "linux")))]
fn version() -> Option<String> { None }

#[cfg(test)]
mod tests {
    use super::from_version;

    #[test]
    fn opt_in_result_contains_only_version_and_system_fields_using_fake_versions() {
        let info = from_version("Windows", "10.0.26100".into()).unwrap();
        assert_eq!(serde_json::to_value(info).unwrap(), serde_json::json!({
            "app_version":env!("CARGO_PKG_VERSION"),"os_name":"Windows","os_version":"10.0.26100"
        }));
        assert!(from_version("macOS", "26.1".into()).is_ok());
    }

    #[test]
    fn incomplete_or_identifying_version_text_is_not_exposed() {
        for version in ["", "unknown", "26.1 (sample host)", "1..2", "1.2.3.4.5.6"] {
            assert_eq!(from_version("macOS", version.into()), Err("environment_unavailable"));
        }
        assert_eq!(from_version("other", "1.2".into()), Err("environment_unavailable"));
    }
}
