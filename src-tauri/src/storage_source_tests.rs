use super::storage_source::*;
use std::{fs, path::Path};
use serde_json::{json, Value};
use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};

fn eligible(name: &str) -> Value {
    json!({"id": name, "text": "example", "tag": "work", "status":"todo",
        "createdAt":1000, "updatedAt":1000, "remindAt":null,
        "notified":false, "deleted":false, "schedule":null})
}

fn root() -> tempfile::TempDir { tempfile::tempdir().unwrap() }

fn library(path: &Path) {
    fs::create_dir_all(path).unwrap();
    fs::write(path.join("todos.json"), br#"{"version":1,"items":[]}"#).unwrap();
}

#[test]
fn a_new_library_can_be_initialized_once_but_disappearance_is_not_a_blank_library() {
    let fixture = root();
    let home = fixture.path();
    let cloud = home.join(CLOUD);
    fs::create_dir_all(cloud.parent().unwrap()).unwrap();
    assert_eq!(resolve(home, None), Ok(cloud.clone()));
    assert!(cloud.join("todos.json").is_file());
    assert_eq!(check(home, &cloud), Ok(()));
    let marker = home.join(".todoball/storage-source.json");
    let original = fs::read(&marker).unwrap();
    assert_eq!(serde_json::from_slice::<Value>(&original).unwrap(), json!({"version":1,"source":"icloud"}));
    assert_eq!(fs::metadata(&marker).unwrap().mode() & 0o777, 0o600);
    fs::remove_file(cloud.join("todos.json")).unwrap();
    library(&home.join(LOCAL));
    assert_eq!(resolve(home, None), Ok(cloud.clone()));
    assert_eq!(check(home, &cloud), Err(OFFLINE.into()));
    assert!(!cloud.join("todos.json").exists());
    assert_eq!(fs::read(marker).unwrap(), original);
    library(&cloud);
    assert_eq!(check(home, &cloud), Ok(()));
}

#[test]
fn first_selection_prefers_a_single_existing_library_and_asks_when_uncertain() {
    for (online, local, cloud, decision) in [
        (false, false, false, None), (false, true, false, None),
        (true, false, true, Some(CLOUD)), (true, true, false, Some(LOCAL)),
        (true, true, true, None)
    ] {
        let fixture = root();
        let home = fixture.path();
        if online { fs::create_dir_all(home.join(CLOUD).parent().unwrap()).unwrap(); }
        if local { library(&home.join(LOCAL)); }
        if cloud { library(&home.join(CLOUD)); }
        assert_eq!(resolve(home, None), decision.map(|d| home.join(d)).ok_or(CHOICE.into()));
        if decision.is_none() {
            assert!(!home.join(".todoball/storage-source.json").exists());
            assert!(choose(home, "other").is_err());
            choose(home, "local").unwrap();
            assert!(choose(home, "icloud").is_err());
            assert_eq!(resolve(home, None), Ok(home.join(LOCAL)));
        }
    }
}

#[test]
fn explicit_paths_are_kept_and_the_standard_cloud_path_still_waits() {
    let fixture = root();
    let home = fixture.path();
    let custom = home.join("custom");
    let cloud = home.join(CLOUD);
    assert_eq!(resolve(home, Some(&custom)), Ok(custom));
    assert_eq!(resolve(home, Some(&cloud)), Ok(cloud.clone()));
    assert_eq!(check(home, &cloud), Err(OFFLINE.into()));
    assert!(!cloud.exists());
    assert!(!home.join(".todoball").exists());
}

#[test]
fn a_marker_with_an_unknown_shape_or_link_is_not_replaced() {
    let fixture = root();
    let home = fixture.path();
    let marker = home.join(".todoball/storage-source.json");
    fs::create_dir(marker.parent().unwrap()).unwrap();
    for content in ["{", r#"{"version":2,"source":"icloud"}"#, r#"{"version":1,"source":"local","future":true}"#] {
        fs::write(&marker, content).unwrap();
        assert_eq!(resolve(home, None), Err(UNAVAILABLE.into()));
        assert!(choose(home, "icloud").is_err());
        assert_eq!(fs::read_to_string(&marker).unwrap(), content);
    }
    fs::remove_file(&marker).unwrap();
    let target = home.join("keep");
    fs::write(&target, br#"{"version":1,"source":"local"}"#).unwrap();
    symlink(&target, &marker).unwrap();
    assert_eq!(resolve(home, None), Err(UNAVAILABLE.into()));
    fs::remove_file(&marker).unwrap();
    fs::hard_link(&target, &marker).unwrap();
    assert_eq!(resolve(home, None), Err(UNAVAILABLE.into()));
}

#[test]
fn placeholder_and_real_link_are_distinct_and_neither_is_overwritten() {
    let fixture = root();
    let home = fixture.path();
    let cloud = home.join(CLOUD);
    fs::create_dir_all(&cloud).unwrap();
    fs::write(cloud.join(".todos.json.icloud"), b"").unwrap();
    assert_eq!(resolve(home, None), Ok(cloud.clone()));
    assert_eq!(check(home, &cloud), Err(OFFLINE.into()));
    assert!(!cloud.join("todos.json").exists());
    symlink(home.join("other"), cloud.join("todos.json")).unwrap();
    assert_eq!(check(home, &cloud), Err(UNAVAILABLE.into()));
    assert!(save_pending(home, &cloud, &eligible("item")).is_err());
}

#[test]
fn offline_captures_survive_reopening_preserve_ids_and_cannot_replace_each_other() {
    let fixture = root();
    let home = fixture.path();
    let cloud = home.join(CLOUD);
    choose(home, "icloud").unwrap();
    let item = eligible("abc-123");
    save_pending(home, &cloud, &item).unwrap();
    let directory = home.join(".todoball/pending-captures");
    let saved = directory.join("abc-123.json");
    let before = fs::metadata(&saved).unwrap();
    assert_eq!(before.mode() & 0o777, 0o600);
    assert_eq!(fs::metadata(&directory).unwrap().mode() & 0o777, 0o700);
    save_pending(home, &cloud, &item).unwrap();
    assert_eq!(fs::metadata(&saved).unwrap().ino(), before.ino());
    let mut changed = item.clone();
    changed["text"] = json!("different");
    assert_eq!(save_pending(home, &cloud, &changed), Err("pending_conflict".into()));
    assert_eq!(resolve(home, None), Ok(cloud.clone()));
    assert_eq!(read_pending(home).unwrap(), vec![item.clone()]);
    assert!(!home.join(LOCAL).exists() && !cloud.exists());
    library(&cloud);
    assert!(save_pending(home, &cloud, &eligible("online")).is_err());
    assert!(save_pending(home, &home.join(LOCAL), &eligible("local")).is_err());
    assert_eq!(read_pending(home).unwrap(), vec![item]);
}

#[test]
fn reject_untrusted_files_or_paths_and_invalid_new_items() {
    let fixture = root();
    let home = fixture.path();
    let cloud = home.join(CLOUD);
    choose(home, "icloud").unwrap();
    let directory = home.join(".todoball/pending-captures");
    for id in ["../x", "/tmp", "A", "", "abc.json", "a/b"] {
        assert!(save_pending(home, &cloud, &eligible(id)).is_err());
    }
    for (key, value) in [("status", json!("done")), ("deleted", json!(true)), ("notified", json!(true)),
        ("text", json!(" ")), ("updatedAt", json!(1)), ("extra", json!(1)), ("schedule", json!({}))] {
        let mut task = eligible("ab");
        task[key] = value;
        assert!(save_pending(home, &cloud, &task).is_err());
    }
    let target = home.join("external");
    fs::create_dir(&target).unwrap();
    symlink(&target, &directory).unwrap();
    assert!(save_pending(home, &cloud, &eligible("ab")).is_err());
    assert!(read_pending(home).is_err());
    assert_eq!(fs::read_dir(&target).unwrap().count(), 0);
    fs::remove_file(&directory).unwrap();
    fs::create_dir(&directory).unwrap();
    fs::set_permissions(&directory, fs::Permissions::from_mode(0o700)).unwrap();
    symlink(target.join("keep"), directory.join("ab.json")).unwrap();
    assert!(save_pending(home, &cloud, &eligible("ab")).is_err());
    assert!(read_pending(home).is_err());
    assert!(!target.join("keep").exists());
}

#[test]
fn active_task_writer_prevents_new_pending_files() {
    let fixture = root();
    let home = fixture.path();
    choose(home, "icloud").unwrap();
    let _guard = crate::protocol_lock::acquire_tasks(home).unwrap();
    assert_eq!(save_pending(home, &home.join(CLOUD), &eligible("a")), Err("data_busy".into()));
    assert!(!home.join(".todoball/pending-captures").exists());
}

#[test]
fn read_only_discovery_does_not_create_a_marker_or_blank_library() {
    let fixture = root();
    let home = fixture.path();
    let cloud = home.join(CLOUD);
    fs::create_dir_all(cloud.parent().unwrap()).unwrap();
    assert_eq!(lookup(home, None), Ok((cloud.clone(), true)));
    assert!(!cloud.exists() && !home.join(".todoball").exists());
    library(&cloud);
    assert_eq!(lookup(home, None), Ok((cloud, false)));
    assert!(!home.join(".todoball").exists());
}

#[test]
fn conflicting_sources_in_one_marker_are_not_a_decision() {
    let fixture = root();
    let home = fixture.path();
    fs::create_dir(home.join(".todoball")).unwrap();
    fs::write(home.join(".todoball/storage-source.json"),
        br#"{"version":1,"source":"icloud","source":"local"}"#).unwrap();
    assert_eq!(resolve(home, None), Err(UNAVAILABLE.into()));
}

#[test]
fn publishing_cannot_replace_a_concurrent_edit_or_an_existing_destination() {
    let fixture = root();
    let home = fixture.path();
    let file = home.join("example.json");
    fs::write(&file, b"old").unwrap();
    let original = fs::metadata(&file).unwrap();
    assert!(files::publish(home, &file, b"new").is_err());
    assert_eq!(fs::read(&file).unwrap(), b"old");
    let result = files::publish_checked(home, &file, b"new", Some((&original, b"old")), || {
        fs::write(&file, b"concurrent").unwrap();
        true
    });
    assert!(result.is_err());
    assert_eq!(fs::read(&file).unwrap(), b"concurrent");
}
