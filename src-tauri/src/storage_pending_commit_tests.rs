use super::storage_pending_commit::Batch;
use super::storage_source as source;
use serde_json::{json, Value};
use std::{fs, path::{Path, PathBuf}, time::Duration};

struct Fixture {
    tmp: tempfile::TempDir,
    cloud: PathBuf,
    item: Value,
    batch: Batch,
}

const EMPTY: &str = r#"{"version":1, "items": [], "extension": 1e400}"#;

impl Fixture {
    fn new(count: usize) -> Self {
        let tmp = tempfile::tempdir().unwrap();
        let cloud = tmp.path().join(source::CLOUD);
        source::choose(tmp.path(), "icloud").unwrap();
        let mut item = json!({"id":"abc-0", "text":"example", "tag":"test", "createdAt":10,
            "updatedAt":10, "remindAt":null, "status":"todo", "deleted":false, "notified":false,
            "schedule":null});
        for i in (0..count).rev() {
            item["id"] = json!(format!("abc-{i}"));
            source::save_pending(tmp.path(), &cloud, &item).unwrap();
        }
        fs::create_dir_all(&cloud).unwrap();
        fs::write(cloud.join("todos.json"), EMPTY).unwrap();
        Self { tmp, cloud, item, batch: Batch::default() }
    }
    fn home(&self) -> &Path { self.tmp.path() }
    fn queue(&self) -> PathBuf { self.home().join(".todoball/pending-captures") }
    fn raw(&self) -> String { fs::read_to_string(self.cloud.join("todos.json")).unwrap() }
    fn scan(&mut self) -> Vec<Value> { self.batch.begin(self.tmp.path(), &self.cloud).unwrap() }
    fn ack(&mut self, expected: &str) -> Result<(), String> {
        self.batch.commit(self.tmp.path(), &self.cloud, &self.item, expected, "view")
    }
}

#[test]
fn restart_and_successful_commit_preserve_the_original_cloud_document() {
    let mut f = Fixture::new(1);
    assert!(f.ack(EMPTY).is_err());
    assert_eq!(f.scan(), vec![f.item.clone()]);
    f.ack(EMPTY).unwrap();
    assert_eq!(f.raw(), EMPTY.replace("[]", &format!("[{}]", f.item)));
    assert_eq!(fs::read_to_string(f.cloud.join("TodoBall.txt")).unwrap(), "view");
    assert!(f.ack(EMPTY).is_err());
    assert!(f.scan().is_empty());
}

#[test]
fn matching_existing_id_can_finish_after_interruption_without_writing_twice() {
    let mut f = Fixture::new(1);
    let existing = EMPTY.replace("[]", &format!("[{}]", f.item));
    fs::write(f.cloud.join("todos.json"), &existing).unwrap();
    f.scan();
    f.ack(&existing).unwrap();
    assert_eq!(f.raw(), existing);
    assert!(f.scan().is_empty());
}

#[test]
fn tombstones_changed_items_duplicate_ids_and_unsupported_versions_must_stay_pending() {
    for kind in ["deleted", "edited", "duplicate", "future", "invalid", "opaque", "duplicate_field"] {
        let mut f = Fixture::new(1);
        let mut saved = f.item.clone();
        let existing = match kind {
            "deleted" => { saved["deleted"] = json!(true); json!({"items":[saved]}).to_string() },
            "edited" => { saved["text"] = json!("edited"); json!({"items":[saved]}).to_string() },
            "duplicate" => json!({"items":[saved, saved]}).to_string(),
            "future" => json!({"version": 2, "items":[]}).to_string(),
            "invalid" => "{".into(),
            "opaque" => r#"{"items":[{"id":"abc-0","future":1e400}]}"#.into(),
            _ => r#"{"items":[{"id":"abc-0","id":"x"}]}"#.into(),
        };
        fs::write(f.cloud.join("todos.json"), &existing).unwrap();
        f.scan();
        assert!(f.ack(&existing).is_err(), "{kind}");
        assert_eq!(f.raw(), existing);
        assert_eq!(f.scan(), vec![f.item.clone()]);
    }
}

#[test]
fn stale_snapshot_invalidates_the_whole_batch_and_a_view_failure_keeps_the_original() {
    let mut f = Fixture::new(2);
    f.scan();
    assert!(f.ack("old").is_err());
    f.item["id"] = json!("abc-1");
    assert!(f.ack(EMPTY).is_err());
    assert_eq!(f.raw(), EMPTY);
    fs::create_dir(f.cloud.join("TodoBall.txt")).unwrap();
    f.scan();
    assert!(f.ack(EMPTY).is_err());
    assert_eq!(f.scan().len(), 2);
    fs::remove_dir(f.cloud.join("TodoBall.txt")).unwrap();
    let current = f.raw();
    f.ack(&current).unwrap();
    assert_eq!(f.scan().len(), 1);
    assert_eq!(f.raw().matches("abc-1").count(), 1);
}

#[test]
fn directory_or_file_replacement_even_with_identical_bytes_stops_this_batch() {
    for selector in ["cloud", "queue", "pending", "tasks"] {
        let mut f = Fixture::new(1);
        f.scan();
        let target = match selector {
            "cloud" => f.cloud.clone(), "queue" => f.queue(),
            "pending" => f.queue().join("abc-0.json"), _ => f.cloud.join("todos.json"),
        };
        let old = f.home().join("previous");
        fs::rename(&target, &old).unwrap();
        if old.is_dir() {
            fs::create_dir(&target).unwrap();
            fs::set_permissions(&target, fs::metadata(&old).unwrap().permissions()).unwrap();
            let name = if selector == "cloud" { "todos.json" } else { "abc-0.json" };
            fs::copy(old.join(name), target.join(name)).unwrap();
        } else { fs::copy(&old, &target).unwrap(); }
        assert!(f.ack(EMPTY).is_err(), "{selector}");
        assert_eq!(f.raw(), EMPTY);
        assert_eq!(f.scan().len(), 1);
    }
}

#[test]
fn scan_is_bounded_and_timed_out_items_are_left_alone() {
    let mut f = Fixture::new(34);
    let first = f.scan();
    assert_eq!(first.len(), 32);
    f.item = first[0].clone();
    f.batch.age_for_test(Duration::from_secs(31));
    assert!(f.ack(EMPTY).is_err());
    assert_eq!(f.raw(), EMPTY);
    for item in f.scan() {
        let previous = f.raw();
        f.item = item;
        f.ack(&previous).unwrap();
    }
    assert_eq!(f.scan().len(), 2);
}

#[test]
fn switching_away_from_cloud_between_scan_and_commit_cannot_redirect_pending_items() {
    let mut f = Fixture::new(1);
    f.scan();
    fs::write(f.home().join(".todoball/storage-source.json"), br#"{"version":1,"source":"local"}"#).unwrap();
    assert!(f.ack(EMPTY).is_err());
    assert_eq!(f.raw(), EMPTY);
    assert_eq!(source::read_pending(f.home()).unwrap().len(), 1);
}

#[test]
fn placeholders_and_external_pending_edits_stop_before_publishing() {
    for choice in ["task", "view", "item"] {
        let mut f = Fixture::new(1);
        f.scan();
        match choice {
            "task" => fs::write(f.cloud.join(".todos.json.icloud"), "").unwrap(),
            "view" => fs::write(f.cloud.join(".TodoBall.txt.icloud"), "").unwrap(),
            _ => {
                let mut item = f.item.clone();
                item["text"] = json!("edited while waiting");
                fs::write(f.queue().join("abc-0.json"), item.to_string()).unwrap();
            }
        }
        assert!(f.ack(EMPTY).is_err());
        assert_eq!(f.raw(), EMPTY);
        assert_eq!(source::read_pending(f.home()).unwrap().len(), 1);
    }
}

#[test]
fn commit_preserves_unknown_fields_and_alternate_number_spellings_byte_for_byte() {
    let mut f = Fixture::new(1);
    let original = r#"{"items" : [ {"id":"old","metadata":[1.0,1e400]} ], "version":1}"#;
    fs::write(f.cloud.join("todos.json"), original).unwrap();
    f.scan();
    f.ack(original).unwrap();
    assert_eq!(f.raw(), original.replace("} ]", &format!("}} ,{}]", f.item)));
}
