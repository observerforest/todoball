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
    node_path: Option<String>,
    server_path: Option<String>,
    data_directory: String,
    reason: Option<&'static str>,
}

struct RuntimeLayout {
    directory: &'static str,
    executable: &'static str,
    unix_executable: bool,
}

fn runtime_layout(os: &str, arch: &str) -> Option<RuntimeLayout> {
    let (directory, executable, unix_executable) = match (os, arch) {
        ("macos", "aarch64") => ("darwin-arm64", "node", true),
        ("macos", "x86_64") => ("darwin-x64", "node", true),
        ("windows", "x86_64") => ("win-x64", "node.exe", false),
        ("windows", "aarch64") => ("win-arm64", "node.exe", false),
        _ => return None,
    };
    Some(RuntimeLayout { directory, executable, unix_executable })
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
        node_path: None,
        server_path: None,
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
    let Some(layout) = runtime_layout(os, arch) else {
        return unavailable(data_directory, "unsupported_platform");
    };
    let node = root.join("runtime").join(layout.directory).join(layout.executable);
    let server = root.join("server.mjs");
    if !nonempty_file(&node) {
        return unavailable(data_directory, "runtime_missing");
    }
    if !executable_file(&node, layout.unix_executable) {
        return unavailable(data_directory, "runtime_not_executable");
    }
    if !nonempty_file(&server) {
        return unavailable(data_directory, "server_missing");
    }
    let (Ok(node_path), Ok(server_path)) = (absolute_string(&node), absolute_string(&server)) else {
        return unavailable(data_directory, "invalid_resource_path");
    };
    McpConnectionInfo {
        available: true,
        node_path: Some(node_path),
        server_path: Some(server_path),
        data_directory,
        reason: None,
    }
}

/// Return checked absolute paths for the bundled runtime, entry point and desktop data.
/// This is read-only: it never starts a service, searches PATH or modifies MCP clients.
#[tauri::command]
pub fn mcp_connection_info(
    app: tauri::AppHandle,
    storage: tauri::State<Storage>,
) -> Result<McpConnectionInfo, String> {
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
    use std::time::{SystemTime, UNIX_EPOCH};

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
            let root = std::env::temp_dir().join(format!("float mcp paths {} {stamp}", std::process::id()));
            fs::create_dir_all(&root).unwrap();
            Self(root)
        }

        fn runtime(&self, os: &str, arch: &str) -> PathBuf {
            let layout = runtime_layout(os, arch).unwrap();
            let node = self.0.join("runtime").join(layout.directory).join(layout.executable);
            fs::create_dir_all(node.parent().unwrap()).unwrap();
            fs::write(&node, "test runtime fixture; never executed").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(&node, fs::Permissions::from_mode(0o755)).unwrap();
            }
            node
        }

        fn server(&self) {
            fs::write(self.0.join("server.mjs"), "// test fixture").unwrap();
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }

    #[test]
    fn finds_both_mac_architectures_with_spaces_and_camel_case_fields() {
        for arch in ["aarch64", "x86_64"] {
            let fixture = Fixture::new();
            let node = fixture.runtime("macos", arch);
            fixture.server();
            let data = absolute_string(&fixture.0.join("Desktop Data")).unwrap();
            let info = inspect_bundle(&fixture.0, data.clone(), "macos", arch);
            assert!(info.available);
            assert_eq!(info.node_path.as_deref(), Some(absolute_string(&node).unwrap().as_str()));
            assert_eq!(info.reason, None);
            let json = serde_json::to_value(info).unwrap();
            assert_eq!(json["dataDirectory"], data);
            assert!(json["serverPath"].as_str().unwrap().ends_with("server.mjs"));
            assert!(json.get("node_path").is_none());
        }
    }

    #[test]
    fn windows_layout_uses_exe_for_x64_and_arm64() {
        for arch in ["x86_64", "aarch64"] {
            let fixture = Fixture::new();
            fixture.runtime("windows", arch);
            fixture.server();
            let info = inspect_bundle(&fixture.0, "data".into(), "windows", arch);
            assert!(info.available);
            assert!(info.node_path.unwrap().ends_with("node.exe"));
        }
    }

    #[test]
    fn missing_or_empty_files_never_expose_a_ready_configuration() {
        let fixture = Fixture::new();
        let missing = inspect_bundle(&fixture.0, "data".into(), "macos", "aarch64");
        assert_eq!(missing.reason, Some("runtime_missing"));
        assert!(missing.node_path.is_none() && missing.server_path.is_none());
        let node = fixture.runtime("macos", "aarch64");
        assert_eq!(inspect_bundle(&fixture.0, "data".into(), "macos", "aarch64").reason, Some("server_missing"));
        fixture.server();
        fs::write(&node, "").unwrap();
        assert_eq!(inspect_bundle(&fixture.0, "data".into(), "macos", "aarch64").reason, Some("runtime_missing"));
    }

    #[cfg(unix)]
    #[test]
    fn mac_runtime_requires_execute_permission() {
        use std::os::unix::fs::PermissionsExt;
        let fixture = Fixture::new();
        let node = fixture.runtime("macos", "aarch64");
        fixture.server();
        fs::set_permissions(node, fs::Permissions::from_mode(0o644)).unwrap();
        let info = inspect_bundle(&fixture.0, "data".into(), "macos", "aarch64");
        assert!(!info.available);
        assert_eq!(info.reason, Some("runtime_not_executable"));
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
