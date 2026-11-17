//! Real metadata IO in owned temporary directories. No process is started/stopped.
use super::*;
use std::{fs, path::PathBuf};

struct Fixture { root: PathBuf, helper: PathBuf, paths: Paths }
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("TodoBall report 中文 {}", uuid::Uuid::new_v4()));
        let helper = root.join("Installer private");
        let app = root.join("App");
        fs::create_dir_all(&helper).unwrap(); fs::create_dir_all(app.join(r"mcp\bin\win-x64")).unwrap();
        let root_text = app.to_str().unwrap();
        let paths = Paths::parse(root_text, &format!(r"{root_text}\mcp\bin\win-x64\.todoball-mcp-install-0123456789abcdef0123456789abcdef.bak")).unwrap();
        fs::write(&paths.backup, b"synthetic retained MCP backup").unwrap();
        Self { root, helper, paths }
    }
    fn notice(&self, names: Vec<Option<String>>) -> Notice {
        Notice { version: env!("CARGO_PKG_VERSION").into(), install_id: self.paths.install_id(), terminated_count: names.len() as u32, parent_names: names }
    }
    fn marker(&self) -> PathBuf { Path::new(&self.paths.root).join(r"mcp\reconnect-notice.json") }
    fn write(&self, notice: &Notice) {
        Writer::at(self.helper.to_str().unwrap(), Budget::new(Instant::now())).unwrap().finish(notice).unwrap();
    }
    fn publish(&self, faults: Faults) -> Result<Published, Error> { publish_at(&self.paths, self.helper.to_str().unwrap(), Budget::new(Instant::now()), faults) }
    fn no_staging(&self) -> bool { !Path::new(&self.paths.root).join(format!(r"mcp\reconnect-notice.{}.tmp", self.paths.install_id())).exists() }
}
impl Drop for Fixture { fn drop(&mut self) { fs::remove_dir_all(&self.root).unwrap(); } }

#[test]
fn zero_termination_replaces_an_old_event_and_same_version_events_stay_distinct() {
    let mut fixture = Fixture::new(); let first = fixture.notice(vec![]);
    fs::write(fixture.marker(), b"synthetic old event").unwrap(); fixture.write(&first);
    assert_eq!(fixture.publish(Faults::default()), Ok(Published::Verified));
    assert_eq!(Notice::decode(&fs::read(fixture.marker()).unwrap(), env!("CARGO_PKG_VERSION"), Some(&first.install_id)), Some(first.clone()));
    fs::remove_file(fixture.helper.join(MARKER)).unwrap();
    fixture.paths.backup = fixture.paths.backup.replace("0123456789abcdef0123456789abcdef", "fedcba9876543210fedcba9876543210");
    let next = fixture.notice(vec![Some("WorkBuddy.exe".into()), None]); fixture.write(&next);
    assert_ne!(first.install_id, next.install_id);
    assert_eq!(fixture.publish(Faults::default()), Ok(Published::Verified));
    assert_eq!(Notice::decode(&fs::read(fixture.marker()).unwrap(), env!("CARGO_PKG_VERSION"), Some(&next.install_id)), Some(next));
    assert!(fixture.no_staging());
}

#[test]
fn report_creation_is_exclusive_and_invalid_reports_never_replace_the_old_marker() {
    let fixture = Fixture::new(); fixture.write(&fixture.notice(vec![None]));
    assert!(Writer::at(fixture.helper.to_str().unwrap(), Budget::new(Instant::now())).is_err());
    fs::write(fixture.marker(), b"old marker").unwrap();
    for bytes in [b"incomplete {".to_vec(), serde_json::to_vec(&Notice { install_id: "f".repeat(32), ..fixture.notice(vec![None]) }).unwrap(), vec![b'x'; 65537]] {
        fs::write(fixture.helper.join(MARKER), bytes).unwrap();
        assert!(fixture.publish(Faults::default()).is_err());
        assert_eq!(fs::read(fixture.marker()).unwrap(), b"old marker"); assert!(fixture.no_staging());
    }
}

#[test]
fn commit_before_and_after_failures_have_different_cleanup_semantics() {
    for mode in 0..3 {
        let fixture = Fixture::new(); let report = fixture.notice(vec![Some("WorkBuddy.exe".into())]); fixture.write(&report);
        fs::write(fixture.marker(), b"old marker").unwrap();
        let faults = Faults { before_commit: mode == 0, after_commit: mode == 1, deadline_after_commit: mode == 2 };
        let result = fixture.publish(faults);
        if mode == 0 { assert!(result.is_err()); assert_eq!(fs::read(fixture.marker()).unwrap(), b"old marker"); }
        else { assert_eq!(result, Ok(Published::Warning)); assert_eq!(Notice::decode(&fs::read(fixture.marker()).unwrap(), env!("CARGO_PKG_VERSION"), Some(&report.install_id)), Some(report)); }
        assert!(fixture.no_staging());
        assert_eq!(fs::read(&fixture.paths.backup).unwrap(), b"synthetic retained MCP backup");
    }
}

#[test]
fn large_unicode_report_uses_full_file_io_and_repeat_publication_never_touches_backup() {
    let fixture = Fixture::new(); let report = fixture.notice(vec![Some(format!("{}.exe", "客".repeat(250))); 64]); fixture.write(&report);
    assert!(fs::metadata(fixture.helper.join(MARKER)).unwrap().len() > 8192);
    for _ in 0..2 { assert_eq!(fixture.publish(Faults::default()), Ok(Published::Verified)); }
    assert_eq!(Notice::decode(&fs::read(fixture.marker()).unwrap(), env!("CARGO_PKG_VERSION"), None), Some(report));
    assert_eq!(fs::read(&fixture.paths.backup).unwrap(), b"synthetic retained MCP backup");
}

#[test]
fn a_locked_destination_or_directory_leaf_cannot_destroy_the_previous_marker() {
    use std::os::windows::fs::OpenOptionsExt;
    let fixture = Fixture::new(); fixture.write(&fixture.notice(vec![None]));
    fs::write(fixture.marker(), b"old marker").unwrap();
    let held = fs::OpenOptions::new().read(true).share_mode(0).open(fixture.marker()).unwrap();
    assert!(fixture.publish(Faults::default()).is_err()); drop(held);
    assert_eq!(fs::read(fixture.marker()).unwrap(), b"old marker"); assert!(fixture.no_staging());
    fs::remove_file(fixture.marker()).unwrap(); fs::create_dir(fixture.marker()).unwrap();
    assert!(fixture.publish(Faults::default()).is_err()); assert!(fixture.marker().is_dir());
}

#[test]
fn report_and_marker_symlink_leaves_are_refused_when_supported() {
    let fixture = Fixture::new(); fixture.write(&fixture.notice(vec![None]));
    let protected = fixture.root.join("protected-synthetic.txt"); fs::write(&protected, b"keep").unwrap();
    if let Err(error) = std::os::windows::fs::symlink_file(&protected, fixture.marker()) {
        if matches!(error.raw_os_error(), Some(5 | 1314)) { eprintln!("SKIP symlink fixture: unavailable without privilege"); return; }
        panic!("{error}");
    }
    assert!(fixture.publish(Faults::default()).is_err());
    assert_eq!(fs::read(&protected).unwrap(), b"keep");
    fs::remove_file(fixture.marker()).unwrap(); fs::remove_file(fixture.helper.join(MARKER)).unwrap();
    std::os::windows::fs::symlink_file(&protected, fixture.helper.join(MARKER)).unwrap();
    assert!(fixture.publish(Faults::default()).is_err());
    assert_eq!(fs::read(&protected).unwrap(), b"keep"); assert!(!fixture.marker().exists());
}

#[test]
fn a_redirected_installation_parent_remains_supported_and_retargeting_is_rejected() {
    let fixture = Fixture::new(); let other = Fixture::new();
    fixture.write(&fixture.notice(vec![None]));
    let alias = fixture.root.join("installation alias");
    if let Err(error) = std::os::windows::fs::symlink_dir(&fixture.paths.root, &alias) {
        if matches!(error.raw_os_error(), Some(5 | 1314)) { eprintln!("SKIP physical alias: unavailable without privilege"); return; }
        panic!("{error}");
    }
    let root = alias.to_str().unwrap();
    let paths = Paths::parse(root, &format!(r"{root}\mcp\bin\win-x64\.todoball-mcp-install-{}.bak", fixture.paths.install_id())).unwrap();
    assert_eq!(publish_at(&paths, fixture.helper.to_str().unwrap(), Budget::new(Instant::now()), Faults::default()), Ok(Published::Verified));
    let budget = Budget::new(Instant::now());
    let bound = Directory::bind_installation(&format!(r"{root}\mcp"), &budget).unwrap();
    fs::remove_dir(&alias).unwrap();
    std::os::windows::fs::symlink_dir(&other.paths.root, &alias).unwrap();
    assert!(bound.verify(&budget).is_err());
    assert!(!other.marker().exists());
    drop(bound); fs::remove_dir(&alias).unwrap();
}
