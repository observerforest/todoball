use super::*;
use std::{fs, os::unix::fs::{symlink, MetadataExt, PermissionsExt}};

fn fixture() -> (tempfile::TempDir, Agents, PathBuf) {
    let root = tempfile::tempdir().unwrap();
    let home = root.path().canonicalize().unwrap();
    fs::create_dir(home.join("Library")).unwrap();
    fs::set_permissions(home.join("Library"), fs::Permissions::from_mode(0o700)).unwrap();
    let uid = home.metadata().unwrap().uid();
    let path = home.join("Library/LaunchAgents/com.threavity.todoball.plist");
    (root, Agents { home, uid }, path)
}

#[test]
fn a_moved_or_aliased_executable_is_not_registered() {
    let (_root, agents, _) = fixture();
    let exe = agents.home.join("Example.app/Contents/MacOS/todoball");
    fs::create_dir_all(exe.parent().unwrap()).unwrap();
    for path in exe.ancestors().skip(1).take(3) {
        fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
    }
    fs::write(&exe, b"example").unwrap();
    fs::set_permissions(&exe, fs::Permissions::from_mode(0o700)).unwrap();
    assert_eq!(installed(&exe).unwrap_err(), Status::Move);
    let original = File::open(&exe).unwrap();
    check_bundle(&exe, agents.uid, &original).unwrap();
    let elsewhere = agents.home.join("other");
    fs::rename(&exe, &elsewhere).unwrap();
    symlink(&elsewhere, &exe).unwrap();
    assert_eq!(check_bundle(&exe, agents.uid, &original), Err(Status::Conflict));
    fs::remove_file(&exe).unwrap();
    fs::copy(&elsewhere, &exe).unwrap();
    assert_eq!(check_bundle(&exe, agents.uid, &original), Err(Status::Conflict));
}

#[test]
fn status_is_read_only_and_only_the_exact_plist_is_removable() {
    let (_root, agents, path) = fixture();
    assert!(!agents.registered().unwrap());
    assert!(!path.parent().unwrap().exists());
    agents.change(true).unwrap();
    assert!(agents.registered().unwrap());
    let body = fs::read_to_string(&path).unwrap();
    assert!(body.contains("<string>/Applications/TodoBall.app/Contents/MacOS/todoball</string>"));
    assert!(body.contains("<string>--launch-at-login</string>"));
    assert!(body.contains("<string>com.threavity.todoball</string>"));
    assert!(body.contains("<key>RunAtLoad</key><true/>"));
    assert!(!body.contains("KeepAlive"));
    assert_eq!(agents.change(true), Err(Status::Conflict));
    agents.change(false).unwrap();
    assert!(!agents.registered().unwrap());
    assert_eq!(fs::read_dir(path.parent().unwrap()).unwrap().count(), 0);
}

#[test]
fn mismatched_content_permissions_identity_or_file_type_stop_both_actions() {
    let (_root, mut agents, path) = fixture();
    agents.change(true).unwrap();
    let reject = |agents: &Agents| {
        assert_eq!(agents.registered(), Err(Status::Conflict));
        assert_eq!(agents.change(true), Err(Status::Conflict));
        assert_eq!(agents.change(false), Err(Status::Conflict));
    };
    let original = fs::read(&path).unwrap();
    let mut other = original.clone();
    other[20] ^= 1;
    fs::write(&path, &other).unwrap();
    reject(&agents);
    assert_eq!(fs::read(&path).unwrap(), other);
    fs::write(&path, &original).unwrap();
    agents.uid ^= 1;
    reject(&agents);
    agents.uid ^= 1;
    fs::set_permissions(&path, fs::Permissions::from_mode(0o666)).unwrap();
    reject(&agents);
    fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).unwrap();
    let second = agents.home.join("other");
    fs::hard_link(&path, &second).unwrap();
    reject(&agents);
    fs::remove_file(&path).unwrap();
    symlink(&second, &path).unwrap();
    reject(&agents);
    assert_eq!(fs::read(&second).unwrap(), original);
}

#[test]
fn directories_must_be_owned_private_and_not_aliases() {
    let (_root, agents, path) = fixture();
    let folder = path.parent().unwrap();
    let elsewhere = agents.home.join("other");
    fs::create_dir(&elsewhere).unwrap();
    symlink(&elsewhere, folder).unwrap();
    assert_eq!(agents.change(true), Err(Status::Conflict));
    assert_eq!(fs::read_dir(&elsewhere).unwrap().count(), 0);
    fs::remove_file(folder).unwrap();
    fs::create_dir(folder).unwrap();
    fs::set_permissions(folder, fs::Permissions::from_mode(0o777)).unwrap();
    assert_eq!(agents.change(true), Err(Status::Conflict));
    assert!(!path.exists());
}
