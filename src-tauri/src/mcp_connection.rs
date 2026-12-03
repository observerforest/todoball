//! Discover the bundled MCP entry point without launching it or changing client settings.
use std::path::Path;
#[cfg(any(debug_assertions, test))]
use std::path::PathBuf;

use serde::Serialize;
use tauri::Manager;

use crate::storage::Storage;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpConnectionInfo {
    available: bool,
    executable_path: Option<String>,
    data_directory: String,
    reason: Option<&'static str>,
}

struct BinaryLayout {
    directory: &'static str,
    executable: &'static str,
    unix_executable: bool,
}

fn binary_layout(os: &str, arch: &str) -> Option<BinaryLayout> {
    let (directory, executable, unix_executable) = match (os, arch) {
        ("macos", "aarch64") => ("darwin-arm64", "todoball-mcp", true),
        ("macos", "x86_64") => ("darwin-x64", "todoball-mcp", true),
        ("windows", "x86_64") => ("win-x64", "todoball-mcp.exe", false),
        ("windows", "aarch64") => ("win-arm64", "todoball-mcp.exe", false),
        _ => return None,
    };
    Some(BinaryLayout { directory, executable, unix_executable })
}

fn absolute_string(path: &Path) -> Result<String, String> {
    std::path::absolute(path)
        .map_err(|error| format!("cannot_resolve_path: {error}"))?
        .to_str()
        .map(str::to_owned)
        .ok_or_else(|| "non_utf8_path".to_owned())
}

fn unavailable(data_directory: String, reason: &'static str) -> McpConnectionInfo {
    McpConnectionInfo {
        available: false,
        executable_path: None,
        data_directory,
        reason: Some(reason),
    }
}

fn nonempty_file(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|metadata| metadata.is_file() && metadata.len() > 0)
}

fn executable_file(path: &Path, require_unix_mode: bool) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if require_unix_mode {
            return std::fs::metadata(path)
                .is_ok_and(|metadata| metadata.permissions().mode() & 0o111 != 0);
        }
    }
    #[cfg(not(unix))]
    let _ = (path, require_unix_mode);
    true
}

fn inspect_bundle(root: &Path, data_directory: String, os: &str, arch: &str) -> McpConnectionInfo {
    let Some(layout) = binary_layout(os, arch) else {
        return unavailable(data_directory, "unsupported_platform");
    };
    let executable = root.join("bin").join(layout.directory).join(layout.executable);
    if !nonempty_file(&executable) {
        return unavailable(data_directory, "binary_missing");
    }
    if !executable_file(&executable, layout.unix_executable) {
        return unavailable(data_directory, "binary_not_executable");
    }
    let Ok(executable_path) = absolute_string(&executable) else {
        return unavailable(data_directory, "invalid_resource_path");
    };
    McpConnectionInfo {
        available: true,
        executable_path: Some(executable_path),
        data_directory,
        reason: None,
    }
}

/// Return checked absolute paths for the bundled native executable and desktop data.
/// This is read-only: it never starts a service, searches PATH or modifies MCP clients.
#[tauri::command]
pub fn mcp_connection_info(app: tauri::AppHandle) -> Result<McpConnectionInfo, String> {
    let storage = Storage::required(&app)?;
    let data_directory = absolute_string(&storage.dir)?;
    let os = std::env::consts::OS;
    let arch = std::env::consts::ARCH;
    let installed = match app.path().resource_dir() {
        Ok(root) => inspect_bundle(&root.join("mcp"), data_directory.clone(), os, arch),
        Err(_) => unavailable(data_directory.clone(), "resources_unavailable"),
    };
    // Development runs may not have copied resources beside the debug executable yet.
    // This branch is absent from release builds, which must use installed resources only.
    #[cfg(debug_assertions)]
    if !installed.available {
        let development = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("resources/mcp");
        let discovered = inspect_bundle(&development, data_directory, os, arch);
        if discovered.available { return Ok(discovered); }
    }
    Ok(installed)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static NEXT_FIXTURE: AtomicU64 = AtomicU64::new(0);

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
            Self::at_stamp(stamp)
        }

        fn at_stamp(stamp: u128) -> Self {
            let sequence = NEXT_FIXTURE.fetch_add(1, Ordering::Relaxed);
            let root = std::env::temp_dir().join(format!("float mcp paths {} {stamp} {sequence}", std::process::id()));
            fs::create_dir(&root).unwrap();
            Self(root)
        }

        fn binary(&self, os: &str, arch: &str) -> PathBuf {
            let layout = binary_layout(os, arch).unwrap();
            let executable = self.0.join("bin").join(layout.directory).join(layout.executable);
            fs::create_dir_all(executable.parent().unwrap()).unwrap();
            fs::write(&executable, "test native executable fixture; never executed").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&executable, fs::Permissions::from_mode(0o755)).unwrap();
            }
            executable
        }

    }

    impl Drop for Fixture {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn simultaneous_fixtures_never_share_or_remove_each_others_files() {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let first = Fixture::at_stamp(stamp);
        let second = Fixture::at_stamp(stamp);
        assert_ne!(first.0, second.0, "a shared clock tick must not reuse another test's directory");
        let executable = second.binary("macos", "aarch64");
        drop(first);
        assert!(executable.is_file(), "dropping one fixture must leave the other's files intact");
    }

    #[test]
    fn finds_both_mac_architectures_with_spaces_and_camel_case_fields() {
        for arch in ["aarch64", "x86_64"] {
            let fixture = Fixture::new();
            let executable = fixture.binary("macos", arch);
            let data = absolute_string(&fixture.0.join("Desktop Data")).unwrap();
            let info = inspect_bundle(&fixture.0, data.clone(), "macos", arch);
            assert!(info.available);
            assert_eq!(info.executable_path.as_deref(), Some(absolute_string(&executable).unwrap().as_str()));
            assert_eq!(info.reason, None);
            let json = serde_json::to_value(info).unwrap();
            assert_eq!(json["dataDirectory"], data);
            assert!(json["executablePath"].as_str().unwrap().ends_with("todoball-mcp"));
            assert!(json.get("executable_path").is_none());
        }
    }

    #[test]
    fn windows_layout_uses_exe_for_x64_and_arm64() {
        for arch in ["x86_64", "aarch64"] {
            let fixture = Fixture::new();
            fixture.binary("windows", arch);
            let info = inspect_bundle(&fixture.0, "data".into(), "windows", arch);
            assert!(info.available);
            assert!(info.executable_path.unwrap().ends_with("todoball-mcp.exe"));
        }
    }

    #[test]
    fn missing_or_empty_files_never_expose_a_ready_configuration() {
        let fixture = Fixture::new();
        let missing = inspect_bundle(&fixture.0, "data".into(), "macos", "aarch64");
        assert_eq!(missing.reason, Some("binary_missing"));
        assert!(missing.executable_path.is_none());
        let executable = fixture.binary("macos", "aarch64");
        fs::write(&executable, "").unwrap();
        assert_eq!(inspect_bundle(&fixture.0, "data".into(), "macos", "aarch64").reason, Some("binary_missing"));
    }

    #[cfg(unix)]
    #[test]
    fn mac_binary_requires_execute_permission() {
        use std::os::unix::fs::PermissionsExt;
        let fixture = Fixture::new();
        let executable = fixture.binary("macos", "aarch64");
        fs::set_permissions(executable, fs::Permissions::from_mode(0o644)).unwrap();
        let info = inspect_bundle(&fixture.0, "data".into(), "macos", "aarch64");
        assert!(!info.available);
        assert_eq!(info.reason, Some("binary_not_executable"));
    }

    #[test]
    fn unsupported_platform_fails_closed_and_data_paths_are_absolutized() {
        let fixture = Fixture::new();
        assert_eq!(inspect_bundle(&fixture.0, "data".into(), "linux", "x86_64").reason, Some("unsupported_platform"));
        let relative = Path::new("relative MCP data");
        let absolute = absolute_string(relative).unwrap();
        assert!(Path::new(&absolute).is_absolute());
        assert_eq!(PathBuf::from(absolute), std::env::current_dir().unwrap().join(relative));
    }
}
