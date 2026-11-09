//! A local directory lock shared with the MCP process, independent of TMPDIR.
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use std::sync::atomic::{AtomicU64, Ordering};
#[path = "lock_owner.rs"]
mod owner_identity;

pub struct ProtocolLock { directory: PathBuf, owner: String }
impl Drop for ProtocolLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.directory.join(&self.owner));
        let _ = fs::remove_dir(&self.directory);
    }
}

fn reclaim(directory: &Path, busy: &str) -> Result<(), String> {
    let entries = fs::read_dir(directory).map_err(|_| busy)?
        .collect::<Result<Vec<_>, _>>().map_err(|_| busy)?;
    if entries.len() == 1 {
        let name = entries[0].file_name().to_string_lossy().into_owned();
        let (pid, token) = name.strip_prefix("owner-").and_then(|s| s.split_once('-')).ok_or(busy)?;
        let pid = pid.parse::<u32>().map_err(|_| busy)?;
        if pid == 0 || pid > 2_147_483_647 || token.is_empty()
            || !token.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') || !owner_identity::owner_is_gone(&directory.join(&name), pid) {
            return Err(busy.into());
        }
        let _ = fs::remove_file(directory.join(name));
    } else if !entries.is_empty() { return Err(busy.into()); }
    // A new owner's directory is nonempty, so this cannot remove a replacement lock.
    let _ = fs::remove_dir(directory);
    Ok(())
}

/// Protocol edits and task edits use independent locks in the same local home.
pub fn acquire(home: &Path) -> Result<ProtocolLock, String> {
    acquire_named(home, "protocol", "protocol_busy")
}

/// Serialize the whole task read-modify-write transaction across desktop and MCP.
/// This is a same-machine lock; iCloud is not a distributed transaction service.
pub fn acquire_tasks(home: &Path) -> Result<ProtocolLock, String> {
    acquire_named(home, "tasks", "data_busy")
}

fn acquire_named(home: &Path, name: &str, busy: &str) -> Result<ProtocolLock, String> {
    let parent = home.join(".todoball/locks");
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let owner = format!("owner-{}-{stamp:x}-{:x}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed));
    let candidate = parent.join(format!(".candidate-{owner}"));
    let directory = parent.join(name);
    fs::create_dir(&candidate).map_err(|e| e.to_string())?;
    let result = (|| {
        fs::write(candidate.join(&owner), owner_identity::owner_metadata()).map_err(|e| e.to_string())?;
        for _ in 0..2 {
            match fs::symlink_metadata(&directory) {
                Ok(metadata) if !metadata.file_type().is_dir() => return Err(busy.into()),
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error.to_string()),
                _ => {},
            }
            match fs::rename(&candidate, &directory) {
                Ok(()) => return Ok(ProtocolLock { directory: directory.clone(), owner: owner.clone() }),
                Err(error) if !directory.exists() => return Err(error.to_string()),
                Err(_) => reclaim(&directory, busy)?,
            }
        }
        Err(busy.into())
    })();
    let _ = fs::remove_file(candidate.join(&owner));
    let _ = fs::remove_dir(candidate);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;
    fn home() -> PathBuf {
        std::env::temp_dir().join(format!("float-protocol-rust-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()))
    }
    fn exited_child() -> u32 {
        #[cfg(unix)]
        let mut child = Command::new("/bin/sh").args(["-c", "exit 0"]).spawn().unwrap();
        #[cfg(windows)]
        let mut child = Command::new("cmd.exe").args(["/C", "exit", "0"]).spawn().unwrap();
        let pid = child.id();
        assert!(child.wait().unwrap().success());
        pid
    }
    #[test]
    fn live_owner_is_not_reclaimed_and_release_preserves_new_owner() {
        let home = home();
        assert!(matches!(owner_identity::process_identity(std::process::id()), owner_identity::ProcessIdentity::Running(_)));
        let first = acquire(&home).unwrap();
        assert!(acquire(&home).is_err());
        let old = ProtocolLock { directory: first.directory.clone(), owner: first.owner.clone() };
        drop(first);
        let second = acquire(&home).unwrap();
        drop(old);
        assert!(acquire(&home).is_err());
        drop(second);
        assert!(acquire(&home).is_ok());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn exited_owner_and_interrupted_release_are_recovered() {
        let home = home();
        let directory = home.join(".todoball/locks/protocol");
        let pid = exited_child();
        assert_eq!(owner_identity::process_identity(pid), owner_identity::ProcessIdentity::Exited);
        fs::create_dir_all(&directory).unwrap();
        fs::write(directory.join(format!("owner-{pid}-abc123")), "").unwrap();
        drop(acquire(&home).unwrap());
        fs::create_dir(&directory).unwrap();
        drop(acquire(&home).unwrap());
        assert!(!directory.exists());
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn unexpected_file_at_lock_path_is_never_replaced() {
        let home = home();
        let directory = home.join(".todoball/locks/protocol");
        fs::create_dir_all(directory.parent().unwrap()).unwrap();
        fs::write(&directory, "unexpected file").unwrap();
        assert!(acquire(&home).is_err());
        assert_eq!(fs::read_to_string(directory).unwrap(), "unexpected file");
        fs::remove_dir_all(home).unwrap();
    }
}

#[cfg(test)]
mod identity_tests {
    use super::*;
    #[test]
    fn reused_pid_is_recovered_but_live_identity_never_expires() {
        let home = std::env::temp_dir().join(format!("float-reused-pid-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        let first = acquire(&home).unwrap();
        let marker = first.directory.join(&first.owner);
        let mut identity: serde_json::Value = serde_json::from_str(&fs::read_to_string(&marker).unwrap()).unwrap();
        assert!(acquire(&home).is_err());
        let current = identity["startedAt"].as_u64().expect("platform birth time");
        identity["startedAt"] = serde_json::json!(current - 1000);
        fs::write(marker, identity.to_string()).unwrap();
        let replacement = acquire(&home).unwrap();
        drop(first);
        assert!(acquire(&home).is_err());
        // Task and protocol locks are separate, but task writers exclude one another.
        let task = acquire_tasks(&home).unwrap();
        assert_eq!(acquire_tasks(&home).err().as_deref(), Some("data_busy"));
        drop(task); drop(replacement);
        fs::remove_dir_all(home).unwrap();
    }
}
