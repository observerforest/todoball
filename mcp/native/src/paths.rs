use std::env;
use std::path::{Path, PathBuf};

/// Resolve the same per-user home used by the legacy MCP and shared protocol lock.
pub fn home_directory() -> Result<PathBuf, String> {
    let names: &[&str] = if cfg!(windows) { &["USERPROFILE", "HOME"] } else { &["HOME"] };
    names.iter().find_map(|key| env::var_os(key).filter(|v| !v.is_empty()).map(PathBuf::from))
        .ok_or_else(|| "Cannot resolve the current user's home directory".to_owned())
}

/// Keep explicit paths. On Mac the shared selector runs on each validated request.
pub fn configured_directory(_home: &Path) -> Option<PathBuf> {
    if let Some(custom) = env::var_os("TODOBALL_DIR").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(custom));
    }
    #[cfg(target_os = "macos")]
    return None;
    #[cfg(not(target_os = "macos"))]
    {
        let home = _home;
        if cfg!(windows) {
            let candidates = [home.join("iCloudDrive/iCloud~is~workflow~my~workflows"), home.join("iCloudDrive/Shortcuts")];
            if let Some(directory) = candidates.into_iter().find(|candidate| candidate.is_dir()) {
                return Some(directory.join("TodoBall"));
            }
        }
        let local = if cfg!(windows) { env::var_os("APPDATA").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join("AppData/Roaming")) }
            else { env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join(".local/share")) };
        Some(local.join("com.threavity.todoball/TodoBall"))
    }
}

pub fn resolve(_home: &Path, configured: Option<&Path>) -> Result<PathBuf, String> {
    #[cfg(target_os = "macos")]
    return crate::storage_source::resolve(_home, configured);
    #[cfg(not(target_os = "macos"))]
    configured.map(Path::to_path_buf).ok_or_else(|| "data_directory_unavailable".to_owned())
}

/// The boolean identifies a genuinely new library. Reads must never create it.
pub fn lookup(home: &Path, configured: Option<&Path>) -> Result<(PathBuf, bool), String> {
    #[cfg(target_os = "macos")]
    return crate::storage_source::lookup(home, configured);
    #[cfg(not(target_os = "macos"))]
    resolve(home, configured).map(|path| (path, false))
}

pub fn cloud(_home: &Path, _directory: &Path) -> bool {
    #[cfg(target_os = "macos")]
    return crate::storage_source::is_cloud(_home, _directory);
    #[cfg(not(target_os = "macos"))]
    false
}

pub fn check(_home: &Path, _directory: &Path) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return crate::storage_source::check(_home, _directory);
    #[cfg(not(target_os = "macos"))]
    Ok(())
}

pub fn offline(home: &Path, directory: &Path) -> Result<bool, String> {
    match check(home, directory) {
        Ok(()) => Ok(false),
        Err(error) if error == "cloud_offline" => Ok(true),
        Err(error) => Err(error),
    }
}

/// A missing cloud directory is never a request to recreate it.
pub fn prepare_write(home: &Path, directory: &Path) -> Result<(), String> {
    check(home, directory)?;
    if !cloud(home, directory) {
        std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub fn explain(error: &str) -> &str {
    match error {
        "storage_choice_required" => "请先打开 Mac 上的 TodoBall，选择要用的清单。",
        "cloud_offline" => "iCloud 暂时不可用。现在只能新增待办，原清单和个人约定请等恢复后再操作。",
        "data_directory_unavailable" => "无法确认清单位置，请先打开 Mac 上的 TodoBall 检查。",
        _ => error,
    }
}
