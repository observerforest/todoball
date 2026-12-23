//! macOS task root shared by the desktop application and its native MCP.
use std::path::{Path, PathBuf};
use serde_json::{json, Value};

#[path = "storage_files.rs"]
pub(crate) mod files;
#[path = "storage_pending.rs"]
pub(crate) mod pending;
pub(crate) use pending::save_pending;

pub(crate) const CLOUD: &str = "Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/TodoBall";
pub(crate) const LOCAL: &str = "Library/Application Support/com.threavity.todoball/TodoBall";
pub(crate) const CHOICE: &str = "storage_choice_required";
pub(crate) const OFFLINE: &str = "cloud_offline";
pub(crate) const UNAVAILABLE: &str = "data_directory_unavailable";
const MARKER: &str = ".todoball/storage-source.json";

pub(crate) fn is_cloud(home: &Path, directory: &Path) -> bool {
    directory == home.join(CLOUD)
}

pub(crate) fn task_lock(home: &Path) -> Result<crate::protocol_lock::ProtocolLock, String> {
    files::ensure(home, &home.join(".todoball"))?;
    files::ensure(home, &home.join(".todoball/locks"))?;
    crate::protocol_lock::acquire_tasks(home)
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Marker {
    version: u8,
    source: String,
}

pub(crate) fn remembered(home: &Path) -> Result<Option<PathBuf>, String> {
    if files::directory(home, &home.join(".todoball"))?.is_none() { return Ok(None); }
    let Some(bytes) = files::read(&home.join(MARKER), 1024, false)? else { return Ok(None); };
    let data: Marker = serde_json::from_slice(&bytes).map_err(|_| UNAVAILABLE)?;
    match (data.version, data.source.as_str()) {
        (1, "icloud") => Ok(Some(home.join(CLOUD))),
        (1, "local") => Ok(Some(home.join(LOCAL))),
        _ => Err(UNAVAILABLE.into()),
    }
}

fn remember(home: &Path, source: &str) -> Result<PathBuf, String> {
    let target = match source {
        "icloud" => home.join(CLOUD),
        "local" => home.join(LOCAL),
        _ => return Err(UNAVAILABLE.into()),
    };
    let marker = json!({"version":1,"source":source});
    files::publish(home, &home.join(MARKER), marker.to_string().as_bytes())?;
    Ok(target)
}

/// Only the desktop's first-run choice may be written explicitly. Never replace a decision.
#[allow(dead_code)] // Desktop only.
pub(crate) fn choose(home: &Path, source: &str) -> Result<(), String> {
    let _lock = task_lock(home)?;
    if remembered(home)?.is_some() { return Err(UNAVAILABLE.into()); }
    remember(home, source).map(|_| ())
}

fn has_tasks(home: &Path, directory: &Path) -> Result<bool, String> {
    if files::directory(home, directory)?.is_none() { return Ok(false); }
    Ok(files::regular(&directory.join("todos.json"))?.is_some()
        || files::regular(&directory.join(".todos.json.icloud"))?.is_some())
}

fn initial(home: &Path) -> Result<&'static str, String> {
    let cloud = home.join(CLOUD);
    // A hidden cloud root cannot distinguish an existing user from a new one.
    if files::directory(home, cloud.parent().ok_or(UNAVAILABLE)?)?.is_none() {
        return Err(CHOICE.into());
    }
    match (has_tasks(home, &home.join(LOCAL))?, has_tasks(home, &cloud)?) {
        (true, true) => Err(CHOICE.into()),
        (true, false) => Ok("local"),
        (false, true) => Ok("icloud"),
        (false, false) => Ok("new"),
    }
}

/// Missing cloud data after selection is an outage, even with a populated local folder.
pub(crate) fn resolve(home: &Path, custom: Option<&Path>) -> Result<PathBuf, String> {
    if let Some(path) = custom {
        if path.as_os_str().is_empty() { return Err(UNAVAILABLE.into()); }
        return Ok(path.to_path_buf());
    }
    if let Some(directory) = remembered(home)? { return Ok(directory); }
    initial(home)?;
    let _lock = task_lock(home)?;
    if let Some(directory) = remembered(home)? { return Ok(directory); }
    match initial(home)? {
        "new" => {
            let cloud = home.join(CLOUD);
            files::ensure(home, &cloud)?;
            if has_tasks(home, &cloud)? { return Err(UNAVAILABLE.into()); }
            files::publish(home, &cloud.join("todos.json"), br#"{"version":1,"items":[]}"#)?;
            remember(home, "icloud")
        }
        source => remember(home, source),
    }
}

/// Metadata checks only. Safe to call while the caller holds the cross-process task lock.
pub(crate) fn check(home: &Path, directory: &Path) -> Result<(), String> {
    if !is_cloud(home, directory) { return Ok(()); }
    let Some(root) = files::directory(home, directory)? else { return Err(OFFLINE.into()); };
    let task = files::regular(&directory.join("todos.json"))?;
    let marker = files::regular(&directory.join(".todos.json.icloud"))?;
    if files::dataless(&root) || task.as_ref().is_none_or(files::dataless) || marker.is_some() {
        return Err(OFFLINE.into());
    }
    Ok(())
}

#[allow(dead_code)] // Desktop only.
pub(crate) fn read_pending(home: &Path) -> Result<Vec<Value>, String> {
    pending::read_pending(home)
}

#[allow(dead_code)] // Desktop only.
pub(crate) fn needs_choice(home: &Path) -> bool {
    matches!(remembered(home), Ok(None)) && matches!(initial(home), Err(reason) if reason == CHOICE)
}

#[allow(dead_code)] // Desktop only.
pub(crate) fn placeholder(home: &Path, directory: &Path) -> bool {
    is_cloud(home, directory)
        && matches!(files::directory(home, directory), Ok(Some(_)))
        && (matches!(files::regular(&directory.join(".todos.json.icloud")), Ok(Some(_)))
            || matches!(files::regular(&directory.join("todos.json")), Ok(Some(meta)) if files::dataless(&meta)))
}

#[allow(dead_code)] // Desktop only.
pub(crate) fn observation(home: &Path, directory: &Path) -> (Option<String>, Option<std::time::SystemTime>) {
    if !is_cloud(home, directory) { return (None, None); }
    let error = check(home, directory).err();
    // An automatic acknowledgement must not start another batch.
    if error.as_deref() != Some(OFFLINE) { return (error, None); }
    let stamp = files::directory(home, &home.join(pending::PENDING)).ok().flatten()
        .and_then(|meta| meta.modified().ok());
    (error, stamp)
}

/// Read-only MCP calls can discover an empty first-use library without creating it.
#[allow(dead_code)] // MCP only.
pub(crate) fn lookup(home: &Path, custom: Option<&Path>) -> Result<(PathBuf, bool), String> {
    if let Some(path) = custom {
        if path.as_os_str().is_empty() { return Err(UNAVAILABLE.into()); }
        return Ok((path.to_path_buf(), false));
    }
    if let Some(directory) = remembered(home)? { return Ok((directory, false)); }
    let source = initial(home)?;
    Ok((home.join(if source == "local" { LOCAL } else { CLOUD }), source == "new"))
}
