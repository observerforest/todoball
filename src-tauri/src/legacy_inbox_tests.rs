use super::*;

fn confirm(path: &Path, expected: &str, processed: &str) -> Ack {
    with_source(path, |file| acknowledge(path, file, expected, processed))
}

#[test]
fn differing_ack_snapshot_leaves_every_byte_for_the_next_import() {
    let home = tempfile::tempdir().unwrap();
    let path = home.path().join("inbox.txt");
    let expected = "done";
    for current in ["later\ndone\ndone\n", "done suffix\r\nlater\r\n", "done\nlater\n"] {
        fs::write(&path, current).unwrap();
        let result = confirm(&path, expected, "done");
        assert_eq!(fs::read(&path).unwrap(), current.as_bytes());
        assert!(result.is_err());
    }
}

#[test]
fn acknowledgement_keeps_unprocessed_bytes_and_only_removes_listed_occurrences() {
    let home = tempfile::tempdir().unwrap();
    let path = home.path().join("inbox.txt");
    let expected = "saved\r\n\r\n{partial\r\nsaved\r\nalso saved";
    fs::write(&path, expected).unwrap();
    confirm(&path, expected, "saved\nalso saved").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"\r\n{partial\r\nsaved\r\n");
}

#[test]
fn unavailable_sources_and_incomplete_acknowledgements_are_never_replaced() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("inbox.txt");
    let marker = temp.path().join(".inbox.txt.icloud");
    let expected = "done\nlater\n";
    assert!(confirm(&path, expected, "done").is_err());
    assert!(!path.exists());

    fs::write(&marker, b"placeholder").unwrap();
    assert!(confirm(&path, expected, "done").is_err());
    assert!(!path.exists());
    fs::write(&path, expected).unwrap();
    assert!(confirm(&path, expected, "done").is_err());
    assert_eq!(fs::read(&path).unwrap(), expected.as_bytes());
    assert_eq!(fs::read(&marker).unwrap(), b"placeholder");
    fs::remove_file(marker).unwrap();

    assert!(confirm(&path, expected, "done\nmissing").is_err());
    assert_eq!(fs::read(&path).unwrap(), expected.as_bytes());
    fs::write(&path, b"done\nlater\n\xff").unwrap();
    assert!(confirm(&path, expected, "done").is_err());
    assert_eq!(fs::read(&path).unwrap(), b"done\nlater\n\xff");
}

#[test]
fn a_previous_temporary_file_does_not_block_the_next_acknowledgement() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("inbox.txt");
    let old_temp = temp.path().join(".inbox.txt.tmp");
    fs::write(&old_temp, "previous contents").unwrap();
    let expected = "done\nlater\r";
    fs::write(&path, expected).unwrap();
    confirm(&path, expected, "done").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"later\r");
    assert_eq!(fs::read(&old_temp).unwrap(), b"previous contents");
    confirm(&path, "later\r", "later\r").unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"");
}

#[cfg(target_os = "macos")]
#[test]
fn an_inbox_writer_can_finish_without_blocking_normal_task_edits() {
    use std::{sync::mpsc, thread, time::Duration};
    use super::super::{consume_saved_lines, save_tasks};

    let home = tempfile::tempdir().unwrap();
    let folder = home.path();
    let path = folder.join("inbox.txt");
    fs::write(&path, "done\n").unwrap();
    fs::write(folder.join("todos.json"), r#"{"version":1,"items":[]}"#).unwrap();
    let (entered, holding) = mpsc::channel();
    let (release, released) = mpsc::channel();
    let (start, started) = mpsc::channel();
    let (done, finished) = mpsc::channel();
    let limit = Duration::from_secs(5);
    thread::scope(|scope| {
        let writer_path = &path;
        let writer = scope.spawn(move || with_source(writer_path, |_| {
            entered.send(()).map_err(|e| e.to_string())?;
            released.recv_timeout(limit).map_err(|e| e.to_string())?;
            fs::write(writer_path, "done\nlater\n").map_err(|e| e.to_string())?;
            Ok(None)
        }));
        holding.recv_timeout(limit).unwrap();
        scope.spawn(|| {
            start.send(()).unwrap();
            done.send(consume_saved_lines(folder, folder, "done\n", "done")).unwrap();
        });
        started.recv_timeout(limit).unwrap();
        let queued = finished.recv_timeout(Duration::from_millis(100));
        let edit = r#"{"version":1,"items":[{"id":"other","text":"edited"}]}"#;
        let saved = save_tasks(folder, folder, edit, "edited", None);
        release.send(()).unwrap();
        writer.join().unwrap().unwrap();
        assert!(matches!(queued, Err(mpsc::RecvTimeoutError::Timeout)));
        assert!(saved.is_ok(), "{saved:?}");
        assert_eq!(finished.recv_timeout(limit).unwrap(), Err(CHANGED.into()));
        assert!(fs::read_to_string(folder.join("todos.json")).unwrap().contains("edited"));
        assert_eq!(fs::read(&path).unwrap(), b"done\nlater\n");
    });
}

#[cfg(windows)]
#[test]
fn windows_ack_replaces_the_path_while_the_original_snapshot_stays_open() {
    use std::{io::Seek, os::windows::fs::MetadataExt};

    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("inbox.txt");
    let expected = "done\nlater\r\n";
    fs::write(&path, expected).unwrap();
    with_source(&path, |source| {
        assert!(OpenOptions::new().write(true).open(&path).is_err());
        let modified = acknowledge(&path, source, expected, "done")?;
        assert_eq!(fs::read(&path).unwrap(), b"later\r\n");
        source.rewind().unwrap();
        let mut old = String::new();
        source.read_to_string(&mut old).unwrap();
        assert_eq!(old, expected);
        const FILE_ATTRIBUTE_TEMPORARY: u32 = 0x100;
        assert_eq!(fs::metadata(&path).unwrap().file_attributes() & FILE_ATTRIBUTE_TEMPORARY, 0);
        Ok(modified)
    }).unwrap();
}

#[cfg(windows)]
#[test]
fn windows_read_only_inbox_keeps_its_bytes_and_leaves_no_staging_file() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("inbox.txt");
    let expected = "done\nlater\n";
    fs::write(&path, expected).unwrap();
    let original = fs::metadata(&path).unwrap().permissions();
    let mut read_only = original.clone();
    read_only.set_readonly(true);
    fs::set_permissions(&path, read_only).unwrap();
    let result = confirm(&path, expected, "done");
    fs::set_permissions(&path, original).unwrap();
    assert!(result.is_err());
    assert_eq!(fs::read(&path).unwrap(), expected.as_bytes());
    assert_eq!(fs::read_dir(temp.path()).unwrap().count(), 1);
}
