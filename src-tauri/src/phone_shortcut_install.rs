//! Install a pair of bundled workflows without overwriting user-owned files.
use std::path::{Path, PathBuf};
use std::fs::{self, OpenOptions};
use std::io::{self, Write};

/// Report readiness only after both localized files are present and verified.
/// The first path preserves the existing desktop response contract.
pub fn install_pair(directory: &Path, workflows: &[(&str, &[u8]); 2]) -> Result<PathBuf, String> {
    let primary = install_once(directory, workflows[0].0, workflows[0].1)?;
    install_once(directory, workflows[1].0, workflows[1].1)?;
    Ok(primary)
}

fn install_once(directory: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    fs::create_dir_all(directory).map_err(|_| "shortcut_prepare_failed")?;
    let path = directory.join(name);
    match OpenOptions::new().write(true).create_new(true).open(&path) {
        Ok(mut file) => {
            // A failed/partial write is not reported as ready. A later attempt
            // verifies the exact bundled bytes rather than trusting existence.
            file.write_all(bytes).and_then(|_| file.sync_all()).map_err(|_| "shortcut_prepare_failed")?;
        }
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            let metadata = fs::symlink_metadata(&path).map_err(|_| "shortcut_prepare_failed")?;
            if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() != bytes.len() as u64 {
                return Err("shortcut_exists".into());
            }
            if fs::read(&path).map_err(|_| "shortcut_prepare_failed")? != bytes {
                return Err("shortcut_exists".into());
            }
        }
        Err(_) => {
            // Windows can report a different create_new error for an existing
            // directory. Classify that conflict from metadata, without retrying
            // the write or following a link. Other failures stay failures.
            #[cfg(windows)]
            if fs::symlink_metadata(&path).is_ok_and(|metadata| {
                !metadata.is_file() || metadata.file_type().is_symlink()
            }) {
                return Err("shortcut_exists".into());
            }
            return Err("shortcut_prepare_failed".into());
        }
    }
    Ok(path)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);

    fn temporary() -> PathBuf {
        let directory = std::env::temp_dir().join(format!("todoball-shortcut-pair-{}-{}-{}",
            std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos(),
            NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir(&directory).unwrap();
        directory
    }

    const WORKFLOWS: [(&str, &[u8]); 2] = [
        ("TodoBall 速记.shortcut", b"fake capture"),
        ("TodoBall 速记提醒.shortcut", b"fake reminder"),
    ];

    #[test]
    fn both_files_go_directly_in_the_requested_folder_and_old_files_are_untouched() {
        let root = temporary();
        let old = root.join("快捷指令安装");
        fs::create_dir(&old).unwrap();
        fs::write(old.join("记入待办球.shortcut"), b"old installer").unwrap();
        let primary = install_pair(&root, &WORKFLOWS).unwrap();
        assert_eq!(primary, root.join(WORKFLOWS[0].0));
        for (name, bytes) in WORKFLOWS { assert_eq!(fs::read(root.join(name)).unwrap(), bytes); }
        let before = fs::metadata(&primary).unwrap().modified().unwrap();
        install_pair(&root, &WORKFLOWS).unwrap();
        assert_eq!(fs::metadata(&primary).unwrap().modified().unwrap(), before);
        fs::remove_file(root.join(WORKFLOWS[1].0)).unwrap();
        install_pair(&root, &WORKFLOWS).unwrap();
        assert_eq!(fs::read(root.join(WORKFLOWS[1].0)).unwrap(), WORKFLOWS[1].1);
        assert_eq!(fs::read(old.join("记入待办球.shortcut")).unwrap(), b"old installer");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_conflict_in_either_file_never_reports_ready_or_overwrites() {
        for index in 0..2 {
            let root = temporary();
            fs::write(root.join(WORKFLOWS[index].0), b"user owned").unwrap();
            assert_eq!(install_pair(&root, &WORKFLOWS).unwrap_err(), "shortcut_exists");
            assert_eq!(fs::read(root.join(WORKFLOWS[index].0)).unwrap(), b"user owned");
            fs::remove_dir_all(root).unwrap();
        }
    }

    #[test]
    fn directory_in_place_of_a_file_is_a_conflict() {
        let root = temporary();
        fs::create_dir(root.join(WORKFLOWS[1].0)).unwrap();
        assert_eq!(install_pair(&root, &WORKFLOWS).unwrap_err(), "shortcut_exists");
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_symlink_to_matching_bytes_is_still_a_conflict() {
        let root = temporary();
        let target = root.join("owned");
        fs::write(&target, WORKFLOWS[1].1).unwrap();
        std::os::unix::fs::symlink(&target, root.join(WORKFLOWS[1].0)).unwrap();
        assert_eq!(install_pair(&root, &WORKFLOWS).unwrap_err(), "shortcut_exists");
        assert_eq!(fs::read(target).unwrap(), WORKFLOWS[1].1);
        fs::remove_dir_all(root).unwrap();
    }
}
