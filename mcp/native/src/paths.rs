use std::env;
use std::path::PathBuf;

/// Resolve the same per-user home used by the legacy MCP and shared protocol lock.
pub fn home_directory() -> Result<PathBuf, String> {
    let names: &[&str] = if cfg!(windows) { &["USERPROFILE", "HOME"] } else { &["HOME"] };
    names.iter().find_map(|key| env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from))
        .ok_or_else(|| "Cannot resolve the current user's home directory".to_owned())
}

/// Prefer an explicit desktop data directory, then the supported iCloud directory, then local app data.
pub fn data_directory(home: &std::path::Path) -> PathBuf {
    if let Some(custom) = env::var_os("TODOBALL_DIR").filter(|v| !v.is_empty()) {
        return PathBuf::from(custom);
    }
    let candidates = if cfg!(target_os = "macos") {
        vec![home.join("Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents")]
    } else if cfg!(windows) {
        vec![home.join("iCloudDrive/iCloud~is~workflow~my~workflows"), home.join("iCloudDrive/Shortcuts")]
    } else { vec![] };
    if let Some(directory) = candidates.into_iter().find(|candidate| candidate.is_dir()) {
        return directory.join("TodoBall");
    }
    let local = if cfg!(target_os = "macos") { home.join("Library/Application Support") }
        else if cfg!(windows) { env::var_os("APPDATA").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join("AppData/Roaming")) }
        else { env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join(".local/share")) };
    local.join("com.threavity.todoball/TodoBall")
}
