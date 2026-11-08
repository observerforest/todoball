//! A local directory lock shared with the MCP process, independent of TMPDIR.
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

pub struct ProtocolLock { directory: PathBuf, owner: String }
impl Drop for ProtocolLock {
    fn drop(&mut self) {
        let _ = fs::remove_file(self.directory.join(&self.owner));
        let _ = fs::remove_dir(&self.directory);
    }
}

fn definitely_exited(pid: u32) -> bool {
    #[cfg(unix)]
    {
        Command::new("/bin/ps").args(["-p", &pid.to_string(), "-o", "pid="]).output()
            .is_ok_and(|out| out.status.code() == Some(1) && out.stdout.is_empty() && out.stderr.is_empty())
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // A typed .NET exception distinguishes a missing PID from an unknown query failure.
        let command = format!("try {{ $null = [System.Diagnostics.Process]::GetProcessById({pid}); exit 0 }} catch [System.ArgumentException] {{ exit 3 }} catch {{ exit 2 }}");
        Command::new("powershell.exe").args(["-NoProfile", "-NonInteractive", "-Command", &command])
            .creation_flags(0x08000000).status().is_ok_and(|status| status.code() == Some(3))
    }
    #[cfg(not(any(unix, windows)))]
    { let _ = pid; false }
}

fn reclaim(directory: &Path) -> Result<(), String> {
    let entries = fs::read_dir(directory).map_err(|_| "protocol_busy")?
        .collect::<Result<Vec<_>, _>>().map_err(|_| "protocol_busy")?;
    if entries.len() == 1 {
        let name = entries[0].file_name().to_string_lossy().into_owned();
        let (pid, token) = name.strip_prefix("owner-").and_then(|s| s.split_once('-')).ok_or("protocol_busy")?;
        let pid = pid.parse::<u32>().map_err(|_| "protocol_busy")?;
        if pid == 0 || pid > 2_147_483_647 || token.is_empty()
            || !token.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-') || !definitely_exited(pid) {
            return Err("protocol_busy".into());
        }
        let _ = fs::remove_file(directory.join(name));
    } else if !entries.is_empty() { return Err("protocol_busy".into()); }
    // A new owner's directory is nonempty, so this cannot remove a replacement lock.
    let _ = fs::remove_dir(directory);
    Ok(())
}

/// Publish a prepared nonempty directory; only demonstrably dead owners are reclaimed.
pub fn acquire(home: &Path) -> Result<ProtocolLock, String> {
    let parent = home.join(".float-todo/locks");
    fs::create_dir_all(&parent).map_err(|e| e.to_string())?;
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    let owner = format!("owner-{}-{stamp:x}", std::process::id());
    let candidate = parent.join(format!(".candidate-{owner}"));
    let directory = parent.join("protocol");
    fs::create_dir(&candidate).map_err(|e| e.to_string())?;
    let result = (|| {
        fs::write(candidate.join(&owner), "").map_err(|e| e.to_string())?;
        for _ in 0..2 {
            match fs::symlink_metadata(&directory) {
                Ok(metadata) if !metadata.file_type().is_dir() => return Err("protocol_busy".into()),
                Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error.to_string()),
                _ => {},
            }
            match fs::rename(&candidate, &directory) {
                Ok(()) => return Ok(ProtocolLock { directory: directory.clone(), owner: owner.clone() }),
                Err(error) if !directory.exists() => return Err(error.to_string()),
                Err(_) => reclaim(&directory)?,
            }
        }
        Err("protocol_busy".into())
    })();
    let _ = fs::remove_file(candidate.join(&owner));
    let _ = fs::remove_dir(candidate);
    result
}

#[cfg(test)]
mod tests {
    use super::*;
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
        assert!(!definitely_exited(std::process::id()));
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
        let directory = home.join(".float-todo/locks/protocol");
        let pid = exited_child();
        assert!(definitely_exited(pid), "the platform PID probe must identify an exited child");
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
        let directory = home.join(".float-todo/locks/protocol");
        fs::create_dir_all(directory.parent().unwrap()).unwrap();
        fs::write(&directory, "unexpected file").unwrap();
        assert!(acquire(&home).is_err());
        assert_eq!(fs::read_to_string(directory).unwrap(), "unexpected file");
        fs::remove_dir_all(home).unwrap();
    }
}
