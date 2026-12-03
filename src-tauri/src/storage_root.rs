//! Locate the desktop task directory before exposing any file operations.
use std::{fs, path::{Path, PathBuf}};

fn icloud_candidates(home: &Path) -> Vec<PathBuf> {
    if cfg!(target_os = "macos") {
        vec![home.join("Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents")]
    } else if cfg!(target_os = "windows") {
        vec![
            home.join("iCloudDrive/iCloud~is~workflow~my~workflows"),
            home.join("iCloudDrive/Shortcuts"),
        ]
    } else {
        vec![]
    }
}

pub(super) fn locate(
    custom: Option<PathBuf>,
    home: impl FnOnce() -> Option<PathBuf>,
    app_data: impl FnOnce() -> Option<PathBuf>,
) -> Option<(PathBuf, bool)> {
    let selected = if let Some(directory) = custom {
        (directory, false)
    } else if let Some(base) = home().and_then(|h| icloud_candidates(&h).into_iter().find(|p| p.is_dir())) {
        (base.join("TodoBall"), true)
    } else {
        (app_data()?.join("TodoBall"), false)
    };
    if selected.0.as_os_str().is_empty() { return None; }
    fs::create_dir_all(&selected.0).ok()?;
    Some(selected)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_application_data_path_does_not_select_or_create_an_alternate_root() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(locate(None, || Some(home.path().into()), || None), None);
        assert_eq!(fs::read_dir(home.path()).unwrap().count(), 0);
    }

    #[test]
    fn configured_or_local_directory_still_works_and_an_unusable_root_is_rejected() {
        let temp = tempfile::tempdir().unwrap();
        let local = temp.path().join("app data");
        assert_eq!(locate(None, || None, || Some(local.clone())), Some((local.join("TodoBall"), false)));
        let custom = temp.path().join("custom");
        assert_eq!(locate(Some(custom.clone()), || panic!(), || panic!()), Some((custom, false)));
        let blocked = temp.path().join("file");
        fs::write(&blocked, b"unchanged").unwrap();
        assert_eq!(locate(None, || None, || Some(blocked.clone())), None);
        assert_eq!(fs::read(blocked).unwrap(), b"unchanged");
    }

    #[cfg(any(target_os = "macos", target_os = "windows"))]
    #[test]
    fn cloud_selection_does_not_need_the_application_data_path() {
        let home = tempfile::tempdir().unwrap();
        let cloud = icloud_candidates(home.path()).remove(0);
        fs::create_dir_all(&cloud).unwrap();
        assert_eq!(locate(None, || Some(home.path().into()), || panic!()), Some((cloud.join("TodoBall"), true)));
    }
}
