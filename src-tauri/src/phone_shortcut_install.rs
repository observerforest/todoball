//! Install both bundled workflows before reporting the path of the first one.
use std::path::{Path, PathBuf};
#[cfg(any(test, not(target_os = "macos")))]
use std::fs;
#[cfg(not(target_os = "macos"))]
use std::fs::OpenOptions;
#[cfg(not(target_os = "macos"))]
use std::io::{self, Write};

#[cfg(target_os = "macos")]
#[path = "phone_shortcut_macos.rs"]
mod macos;
#[cfg(target_os = "macos")]
#[path = "phone_shortcut_releases.rs"]
mod releases;

type Pair<'a> = [(&'a str, &'a [u8]); 2];

#[cfg(target_os = "macos")]
pub fn install_icloud_pair(
    home: &Path,
    directory: &Path,
    workflows: &Pair<'_>,
) -> Result<(PathBuf, bool), String> {
    let expected = home.join("Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/TodoBall");
    if !home.is_absolute() || directory != expected {
        return Err("shortcut_exists".into());
    }
    let folder = macos::Folder::open(directory)?;
    let updated = macos::install(&folder, workflows, releases::RELEASED)?;
    Ok((directory.join(workflows[0].0), updated))
}

/// Export never gets the list of replaceable files, even on a Mac.
#[cfg(target_os = "macos")]
pub fn install_pair(directory: &Path, workflows: &Pair<'_>) -> Result<PathBuf, String> {
    let folder = macos::Folder::open_download(directory)?;
    macos::install(&folder, workflows, &[])?;
    Ok(directory.join(workflows[0].0))
}

#[cfg(not(target_os = "macos"))]
pub fn install_pair(directory: &Path, workflows: &Pair<'_>) -> Result<PathBuf, String> {
    let primary = install_once(directory, workflows[0].0, workflows[0].1)?;
    install_once(directory, workflows[1].0, workflows[1].1)?;
    Ok(primary)
}

#[cfg(not(target_os = "macos"))]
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
            return Err(failed_create_reason(&path).into());
        }
    }
    Ok(path)
}

#[cfg(any(test, not(target_os = "macos")))]
fn failed_create_reason(path: &Path) -> &'static str {
    // Classify any entry at the exact destination without following links or
    // relying on platform-specific create_new error codes. Never retry a write.
    if fs::symlink_metadata(path).is_ok() {
        "shortcut_exists"
    } else {
        "shortcut_prepare_failed"
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::time::{SystemTime, UNIX_EPOCH};
    use std::sync::atomic::{AtomicU64, Ordering};

    static NEXT_DIRECTORY: AtomicU64 = AtomicU64::new(0);

    pub(super) fn temporary() -> PathBuf {
        let directory = std::env::temp_dir().join(format!("todoball-shortcut-pair-{}-{}-{}",
            std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos(),
            NEXT_DIRECTORY.fetch_add(1, Ordering::Relaxed)));
        fs::create_dir(&directory).unwrap();
        fs::canonicalize(directory).unwrap()
    }

    pub(super) const WORKFLOWS: [(&str, &[u8]); 2] = [
        ("TodoBall速记.shortcut", b"fake capture"),
        ("TodoBall速记提醒.shortcut", b"fake reminder"),
    ];

    #[cfg(target_os = "macos")]
    #[test]
    fn preflight_both_files_before_creating_the_first() {
        let root = temporary();
        fs::write(root.join(WORKFLOWS[1].0), b"changed").unwrap();
        assert_eq!(install_pair(&root, &WORKFLOWS).unwrap_err(), "shortcut_exists");
        assert!(!root.join(WORKFLOWS[0].0).exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn do_not_install_over_an_offline_placeholder() {
        let root = temporary();
        let marker = root.join(format!(".{}.icloud", WORKFLOWS[1].0));
        fs::write(&marker, b"offline").unwrap();
        assert_eq!(install_pair(&root, &WORKFLOWS).unwrap_err(), "shortcut_exists");
        assert!(!root.join(WORKFLOWS[1].0).exists());
        assert_eq!(fs::read(marker).unwrap(), b"offline");
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_hard_link_to_matching_bytes_is_still_a_conflict() {
        let root = temporary();
        let original = root.join("original");
        fs::write(&original, WORKFLOWS[0].1).unwrap();
        fs::hard_link(&original, root.join(WORKFLOWS[0].0)).unwrap();
        assert_eq!(install_pair(&root, &WORKFLOWS).unwrap_err(), "shortcut_exists");
        assert_eq!(fs::read(original).unwrap(), WORKFLOWS[0].1);
        fs::remove_dir_all(root).unwrap();
    }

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

    #[test]
    fn failed_create_with_any_existing_entry_is_a_conflict_on_every_platform() {
        let root = temporary();
        let file = root.join("file.shortcut");
        let directory = root.join("directory.shortcut");
        fs::write(&file, b"existing installer").unwrap();
        fs::create_dir(&directory).unwrap();
        // Windows may return AccessDenied instead of AlreadyExists. Exercise
        // the error path independently of the host's create_new error mapping.
        assert_eq!(failed_create_reason(&file), "shortcut_exists");
        assert_eq!(failed_create_reason(&directory), "shortcut_exists");
        assert_eq!(failed_create_reason(&root.join("absent")), "shortcut_prepare_failed");
        assert_eq!(fs::read(&file).unwrap(), b"existing installer");
        fs::remove_dir_all(root).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn failed_create_detects_a_dangling_link_without_following_it() {
        let root = temporary();
        let link = root.join("dangling.shortcut");
        std::os::unix::fs::symlink(root.join("absent"), &link).unwrap();
        assert_eq!(failed_create_reason(&link), "shortcut_exists");
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_symlink());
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
