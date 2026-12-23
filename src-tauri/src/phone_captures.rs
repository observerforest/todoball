//! Phone captures are immutable UUID-named files, not a shared append file.
//! Acknowledgement first atomically claims one file, then compares its bytes.
//! Concurrent new captures remain untouched; an interrupted/changed claim is
//! still readable from the processing directory on the next import.

#[path = "phone_capture_version.rs"]
mod capture_version;

use serde::Serialize;
use std::collections::BTreeMap;
use std::fs::{self, Metadata, OpenOptions};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const LIMIT: u64 = 64 * 1024;
const MAX_TEXT_UNITS: usize = 8_000;
const BATCH: usize = 200;
const PROCESSING: &str = ".processing";
static CLAIM_SEQUENCE: AtomicU64 = AtomicU64::new(0);
static CURSORS: OnceLock<Mutex<BTreeMap<PathBuf, usize>>> = OnceLock::new();

#[derive(Serialize)]
pub struct CaptureFile {
    pub name: String,
    pub content: String,
}

#[derive(Clone)]
struct Candidate {
    name: String,
    path: PathBuf,
}

fn valid_name(name: &str) -> bool {
    // Shortcuts can infer .txt when saving JSON text, including receipts.
    let Some((id, suffix)) = name.split_once('.') else { return false; };
    id.len() == 36 && matches!(suffix, "json" | "txt" | "reminder.json" | "reminder.txt")
        && id.bytes().enumerate().all(|(i, byte)| {
            if [8, 13, 18, 23].contains(&i) { byte == b'-' } else { byte.is_ascii_hexdigit() }
        })
}

fn regular(metadata: &Metadata) -> bool {
    // On Windows Rust classifies name-surrogate reparse tags as symlinks.
    // Cloud-file tags are not name surrogates: rejecting every reparse point
    // would incorrectly reject hydrated iCloud/OneDrive files too.
    metadata.is_file() && !metadata.file_type().is_symlink()
}

fn directory(path: &Path) -> io::Result<()> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "capture directory is not a regular directory"));
    }
    Ok(())
}

/// Create only the app's captures directory, refusing an existing link.
pub fn ensure_capture_dir(data_directory: &Path) -> Result<PathBuf, String> {
    let root = data_directory.join("captures");
    match fs::create_dir(&root) {
        Ok(()) => {},
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {},
        Err(_) => return Err("captures_unavailable".into()),
    }
    directory(&root).map_err(|_| "captures_unavailable")?;
    Ok(root)
}

fn processing(root: &Path, create: bool) -> io::Result<PathBuf> {
    directory(root)?;
    let path = root.join(PROCESSING);
    if create {
        match fs::create_dir(&path) {
            Ok(()) => {},
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {},
            Err(error) => return Err(error),
        }
    }
    directory(&path)?;
    Ok(path)
}

fn valid_claim_directory(name: &str) -> bool {
    let Some(rest) = name.strip_prefix("claim-") else { return false; };
    let parts: Vec<_> = rest.split('-').collect();
    name.len() <= 100 && parts.len() == 3 && parts.iter().all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
}

fn candidates(root: &Path) -> io::Result<Vec<Candidate>> {
    directory(root)?;
    let mut found = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if let Some(name) = entry.file_name().to_str().filter(|name| valid_name(name)) {
            found.push(Candidate { name: name.to_owned(), path: entry.path() });
        }
    }
    match processing(root, false) {
        Ok(staging) => {
            for entry in fs::read_dir(staging)? {
                let entry = entry?;
                let Some(name) = entry.file_name().to_str().map(str::to_owned) else { continue; };
                if !valid_claim_directory(&name) || directory(&entry.path()).is_err() { continue; }
                for file in fs::read_dir(entry.path())? {
                    let file = file?;
                    if let Some(name) = file.file_name().to_str().filter(|name| valid_name(name)) {
                        found.push(Candidate { name: name.to_owned(), path: file.path() });
                    }
                }
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {},
        Err(error) => return Err(error),
    }
    found.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(found)
}

fn dataless(metadata: &Metadata) -> bool {
    #[cfg(target_os = "macos")]
    {
        use std::os::macos::fs::MetadataExt;
        metadata.st_flags() & 0x40000000 != 0 // UF_DATALESS: do not block opening an offline placeholder.
    }
    #[cfg(not(target_os = "macos"))]
    { let _ = metadata; false }
}

fn read_prefix(path: &Path) -> io::Result<(Vec<u8>, bool)> {
    let before = fs::symlink_metadata(path)?;
    if !regular(&before) || dataless(&before) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "capture not ready"));
    }
    let mut options = OpenOptions::new(); options.read(true);
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(0x100); // O_NOFOLLOW.
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(0x20000); // O_NOFOLLOW.
    }
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::OpenOptionsExt;
        options.custom_flags(0x00200000); // FILE_FLAG_OPEN_REPARSE_POINT.
    }
    let file = options.open(path)?;
    let after = file.metadata()?;
    if !regular(&after) || dataless(&after) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "capture not ready"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if before.dev() != after.dev() || before.ino() != after.ino() {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "capture changed"));
        }
    }
    let mut data = Vec::new(); file.take(LIMIT + 1).read_to_end(&mut data)?;
    let oversized = data.len() as u64 > LIMIT;
    data.truncate(LIMIT as usize);
    Ok((data, oversized))
}

fn bytes(path: &Path) -> io::Result<Vec<u8>> {
    let (data, oversized) = read_prefix(path)?;
    if oversized { return Err(io::Error::new(io::ErrorKind::InvalidData, "capture too large")); }
    Ok(data)
}

fn read_batch(root: &Path, cursor: &mut usize) -> io::Result<Vec<CaptureFile>> {
    let found = candidates(root)?;
    if found.is_empty() { *cursor = 0; return Ok(Vec::new()); }
    let count = found.len().min(BATCH);
    let start = *cursor % found.len();
    let mut result = Vec::with_capacity(count);
    for offset in 0..count {
        let candidate = &found[(start + offset) % found.len()];
        // Return bounded raw text for the JS schema validator. An empty value
        // exposes an unreadable/oversize/link issue without opening its target.
        let content = match read_prefix(&candidate.path) {
            Ok((data, oversized)) => {
                if capture_version::deferred(&candidate.name, &data, oversized) { continue; }
                if oversized { String::new() } else { String::from_utf8(data).unwrap_or_default() }
            }
            Err(_) => String::new(),
        };
        // The JSON needs at least one byte per UTF-16 unit. Small files cannot exceed the text limit.
        if content.len() > MAX_TEXT_UNITS && record_status(&candidate.name, &content) == RecordStatus::LongText {
            continue;
        }
        result.push(CaptureFile { name: candidate.name.clone(), content });
    }
    // Round-robin avoids a batch of malformed captures starving later records.
    *cursor = (start + count) % found.len();
    Ok(result)
}

fn zoned_time(value: &str) -> bool {
    fn number(value: &[u8]) -> Option<u32> {
        if value.is_empty() || !value.iter().all(u8::is_ascii_digit) { return None; }
        Some(value.iter().fold(0, |number, byte| number * 10 + u32::from(byte - b'0')))
    }
    let bytes = value.as_bytes();
    if bytes.len() < 20 || bytes[4] != b'-' || bytes[7] != b'-' || bytes[10] != b'T' || bytes[13] != b':' || bytes[16] != b':' { return false; }
    let (Some(year), Some(month), Some(day), Some(hour), Some(minute), Some(second)) =
        (number(&bytes[..4]), number(&bytes[5..7]), number(&bytes[8..10]), number(&bytes[11..13]), number(&bytes[14..16]), number(&bytes[17..19])) else { return false; };
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let days = match month { 4 | 6 | 9 | 11 => 30, 2 if leap => 29, 2 => 28, 1 | 3 | 5 | 7 | 8 | 10 | 12 => 31, _ => return false };
    if day == 0 || day > days || hour > 23 || minute > 59 || second > 59 { return false; }
    let mut index = 19;
    if bytes[index] == b'.' {
        index += 1; let first = index;
        while index < bytes.len() && bytes[index].is_ascii_digit() { index += 1; }
        if index == first { return false; }
    }
    let zone = &bytes[index..];
    if zone == b"Z" { return true; }
    if !matches!(zone.first(), Some(b'+') | Some(b'-')) { return false; }
    let (hours, minutes) = match zone.len() {
        5 => (number(&zone[1..3]), number(&zone[3..5])),
        6 if zone[3] == b':' => (number(&zone[1..3]), number(&zone[4..6])),
        _ => return false,
    };
    hours.is_some_and(|hours| hours <= 23) && minutes.is_some_and(|minutes| minutes <= 59)
}

#[derive(PartialEq)]
enum RecordStatus { Ready, LongText, Invalid }

fn record_status(name: &str, content: &str) -> RecordStatus {
    use RecordStatus::{Invalid, LongText, Ready};
    if !valid_name(name) || content.len() as u64 > LIMIT { return Invalid; }
    let Ok(value) = serde_json::from_str::<serde_json::Value>(content) else { return Invalid; };
    if value["id"] != &name[..36] { return Invalid; }
    if name[36..].starts_with(".reminder.") {
        return if value.as_object().is_some_and(|fields| fields.len() == 2)
            && value["remindAt"].as_str().is_some_and(zoned_time) { Ready } else { Invalid };
    }
    let Some(text) = value["text"].as_str() else { return Invalid; };
    if value["kind"] != "todoball.capture" || value["version"] != 1 || text.trim().is_empty()
        || !value["createdAt"].as_str().is_some_and(zoned_time)
        || !value.get("remindAt").is_some_and(|time| time.is_null() || time.as_str().is_some_and(zoned_time))
        || value.get("appleReminder").is_some_and(|value| !value.is_boolean())
        || (value["appleReminder"] == true && value["remindAt"].is_null()) {
        return Invalid;
    }
    if text.encode_utf16().count() > MAX_TEXT_UNITS { LongText } else { Ready }
}

fn valid_record(name: &str, content: &str) -> bool {
    record_status(name, content) == RecordStatus::Ready
}

fn claim_directory(root: &Path) -> io::Result<PathBuf> {
    let staging = processing(root, true)?;
    for _ in 0..4 {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
        let sequence = CLAIM_SEQUENCE.fetch_add(1, Ordering::Relaxed);
        let path = staging.join(format!("claim-{}-{nanos}-{sequence}", std::process::id()));
        match fs::create_dir(&path) {
            Ok(()) => return Ok(path),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {},
            Err(error) => return Err(error),
        }
    }
    Err(io::Error::new(io::ErrorKind::AlreadyExists, "capture claim collision"))
}

fn remove_empty_claim(path: &Path) {
    if path.file_name().and_then(|name| name.to_str()).is_some_and(valid_claim_directory)
        && path.parent().and_then(Path::file_name).is_some_and(|name| name == PROCESSING) {
        let _ = fs::remove_dir(path); // Only succeeds if empty; never recursive.
    }
}

fn acknowledge(root: &Path, name: &str, content: &str) -> io::Result<bool> {
    acknowledge_with_hook(root, name, content, || {})
}

/// The hook exists only to make the exact read/rename interleaving testable.
/// Production passes a no-op; all destructive work targets the claimed file.
fn acknowledge_with_hook<F: FnOnce()>(root: &Path, name: &str, content: &str, before_claim: F) -> io::Result<bool> {
    if !valid_record(name, content) { return Ok(false); }
    let mut selected = None;
    for candidate in candidates(root)?.into_iter().filter(|candidate| candidate.name == name) {
        if bytes(&candidate.path).is_ok_and(|data| data == content.as_bytes()) { selected = Some(candidate); break; }
    }
    let Some(selected) = selected else { return Ok(false); };
    let claim = claim_directory(root)?;
    let claimed_file = claim.join(name);
    before_claim();
    if let Err(error) = fs::rename(&selected.path, &claimed_file) {
        let _ = fs::remove_dir(&claim);
        if error.kind() == io::ErrorKind::NotFound { return Ok(false); }
        return Err(error);
    }
    if let Some(parent) = selected.path.parent() { remove_empty_claim(parent); }
    // A replacement during the rename window is retained in the processing
    // queue. Both normal reads and future acknowledgements discover it there.
    if !bytes(&claimed_file).is_ok_and(|data| data == content.as_bytes()) { return Ok(false); }
    fs::remove_file(claimed_file)?;
    fs::remove_dir(claim)?;
    Ok(true)
}

#[tauri::command]
pub async fn read_phone_captures(app: AppHandle) -> Result<Vec<CaptureFile>, String> {
    let directory = crate::storage::Storage::required(&app)?.dir.clone();
    // Even directory enumeration can wait on a cloud provider or a privacy
    // prompt. Never perform capture I/O on the native UI/event-loop thread.
    tauri::async_runtime::spawn_blocking(move || {
        let root = ensure_capture_dir(&directory)?;
        let mut cursors = CURSORS.get_or_init(|| Mutex::new(BTreeMap::new())).lock().map_err(|_| "captures_busy")?;
        let cursor = cursors.entry(root.clone()).or_default();
        read_batch(&root, cursor).map_err(|_| "captures_unavailable".into())
    }).await.map_err(|_| "captures_unavailable".to_owned())?
}

fn ack_saved_capture(home: &Path, directory: &Path, name: &str, content: &str) -> Result<bool, String> {
    crate::storage::with_supported_tasks(home, directory, |snapshot| {
        snapshot.ok_or("tasks_unavailable")?;
        let root = ensure_capture_dir(directory)?;
        acknowledge(&root, name, content).map_err(|_| "capture_ack_failed".into())
    })
}

#[tauri::command]
pub async fn ack_phone_capture(app: AppHandle, name: String, content: String) -> Result<bool, String> {
    let directory = crate::storage::Storage::required(&app)?.dir.clone();
    let home = app.path().home_dir().map_err(|err| err.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        ack_saved_capture(&home, &directory, &name, &content)
    }).await.map_err(|_| "capture_ack_failed".to_owned())?
}

#[derive(Clone, PartialEq, Eq)]
struct Fingerprint { length: u64, modified: Option<SystemTime>, file: bool, offline: bool }

fn fingerprint(path: &Path) -> io::Result<Fingerprint> {
    let metadata = fs::symlink_metadata(path)?;
    Ok(Fingerprint { length: metadata.len(), modified: metadata.modified().ok(), file: regular(&metadata), offline: dataless(&metadata) })
}

fn snapshot(root: &Path) -> io::Result<BTreeMap<PathBuf, Fingerprint>> {
    let mut state = BTreeMap::new();
    for candidate in candidates(root)? {
        if let Ok(value) = fingerprint(&candidate.path) { state.insert(candidate.path, value); }
    }
    // Old-style iCloud placeholders are hidden files, not readable captures.
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if let Some(name) = entry.file_name().to_str() {
            if name.strip_prefix('.').and_then(|name| name.strip_suffix(".icloud")).is_some_and(valid_name) {
                if let Ok(value) = fingerprint(&entry.path()) { state.insert(entry.path(), value); }
            }
        }
    }
    Ok(state)
}

#[cfg(target_os = "macos")]
#[derive(Default)]
struct Downloads {
    attempted: BTreeMap<PathBuf, Fingerprint>,
    child: Option<std::process::Child>,
}

#[cfg(target_os = "macos")]
impl Downloads {
    fn tick(&mut self, state: &BTreeMap<PathBuf, Fingerprint>) {
        use std::process::{Command, Stdio};
        self.attempted.retain(|path, _| state.contains_key(path));
        if let Some(child) = &mut self.child {
            match child.try_wait() {
                Ok(Some(_)) => self.child = None,
                _ => return, // At most one downloader process, even if it stalls.
            }
        }
        for (path, fingerprint) in state {
            if !fingerprint.file || self.attempted.get(path) == Some(fingerprint) { continue; }
            let placeholder = path.file_name().and_then(|name| name.to_str())
                .and_then(|name| name.strip_prefix('.')).and_then(|name| name.strip_suffix(".icloud"));
            if !fingerprint.offline && placeholder.is_none() { continue; }
            let target = placeholder.map_or_else(|| path.clone(), |name| path.with_file_name(name));
            self.attempted.insert(path.clone(), fingerprint.clone());
            self.child = Command::new("/usr/bin/brctl").arg("download").arg(target)
                .stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).spawn().ok();
            break; // Once per path fingerprint; never an unbounded retry loop.
        }
    }
}

pub fn start_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        // Wait for access to the original task folder. Only observation repeats;
        // creating the captures folder is attempted once, after recovery.
        let directory = loop {
            match crate::storage::Storage::required(&app) {
                Ok(storage) => break storage.dir.clone(),
                Err(reason) if reason == "cloud_offline" => std::thread::sleep(Duration::from_secs(2)),
                Err(_) => return,
            }
        };
        let Ok(root) = ensure_capture_dir(&directory) else { return; };
        let mut previous = snapshot(&root).unwrap_or_default();
        #[cfg(target_os = "macos")]
        let mut downloads = Downloads::default();
        loop {
            #[cfg(target_os = "macos")]
            if crate::storage::Storage::required(&app).is_ok() { downloads.tick(&previous); }
            std::thread::sleep(Duration::from_secs(2));
            let Ok(current) = snapshot(&root) else { continue; };
            if current != previous { let _ = app.emit("phone-captures-changed", ()); }
            previous = current;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct TestDirectory(PathBuf);
    impl TestDirectory {
        fn new() -> Self {
            let sequence = CLAIM_SEQUENCE.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!("todoball-captures-test-{}-{}-{sequence}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
            fs::create_dir(&path).unwrap(); Self(path)
        }
        fn captures(&self) -> PathBuf { ensure_capture_dir(&self.0).unwrap() }
    }
    impl Drop for TestDirectory { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }

    const ID: &str = "11111111-1111-4111-8111-111111111111";
    const NAME: &str = "11111111-1111-4111-8111-111111111111.json";
    fn record(id: &str, text: &str) -> String {
        json!({"kind":"todoball.capture","version":1,"id":id,"text":text,
            "createdAt":"2026-11-08T12:00:00+08:00","remindAt":null,"appleReminder":false}).to_string()
    }

    #[test]
    fn store_upgraded_after_persist_keeps_body_and_receipt_at_their_original_paths() {
        let home = TestDirectory::new();
        let directory = home.0.join("data");
        fs::create_dir(&directory).unwrap();
        let root = ensure_capture_dir(&directory).unwrap();
        let body = record(ID, "captured");
        let receipt_name = format!("{ID}.reminder.json");
        let receipt = json!({"id":ID, "remindAt":"2026-10-02T03:00:00Z"}).to_string();
        fs::write(root.join(NAME), &body).unwrap();
        fs::write(root.join(&receipt_name), &receipt).unwrap();
        fs::write(directory.join("todos.json"), r#"{"version":1,"items":[]}"#).unwrap();
        let already_read = read_batch(&root, &mut 0).unwrap();
        let future = br#"{"version":2, "rows":null}"#;
        fs::write(directory.join("todos.json"), future).unwrap();
        for file in already_read {
            assert_eq!(ack_saved_capture(&home.0, &directory, &file.name, &file.content), Err("task_schema_newer".into()));
        }
        assert_eq!(fs::read(directory.join("todos.json")).unwrap(), future);
        assert_eq!(fs::read(root.join(NAME)).unwrap(), body.as_bytes());
        assert_eq!(fs::read(root.join(receipt_name)).unwrap(), receipt.as_bytes());
    }

    #[test]
    fn a_batch_of_future_captures_and_receipts_leaves_room_for_current_format() {
        let dir = TestDirectory::new();
        let root = dir.captures();
        let future = r#"{ "version":2, "newFormat":"untouched" }"#;
        for index in 0..BATCH + 1 {
            let suffix = if index % 2 == 0 { ".json" } else { ".reminder.json" };
            fs::write(root.join(format!("00000000-0000-4000-8000-{index:012}{suffix}")), future).unwrap();
        }
        fs::write(root.join(NAME), record(ID, "import me")).unwrap();
        let mut cursor = 0;
        assert!(read_batch(&root, &mut cursor).unwrap().is_empty());
        let batch = read_batch(&root, &mut cursor).unwrap();
        assert_eq!(batch.len(), 1);
        assert_eq!(batch[0].name, NAME);
        assert!(acknowledge(&root, NAME, &batch[0].content).unwrap());
        assert!(read_batch(&root, &mut 0).unwrap().is_empty());
        assert_eq!(fs::read_dir(&root).unwrap().filter_map(Result::ok).filter(|e| e.file_type().unwrap().is_file())
            .filter(|e| fs::read(e.path()).unwrap() == future.as_bytes()).count(), BATCH+1);
    }

    #[test]
    fn names_reject_traversal_non_uuid_and_wrong_extensions() {
        assert!(valid_name(NAME));
        assert!(valid_name(&format!("{ID}.txt")));
        for value in ["../todos.json", "capture.json", "11111111-1111-4111-8111-111111111111.json/..", "11111111-1111-4111-8111-111111111111.exe"] { assert!(!valid_name(value)); }
    }

    #[test]
    fn shortcut_text_capture_is_read_and_acknowledged_only_when_its_content_matches() {
        let temp = TestDirectory::new(); let root = temp.captures();
        let name = format!("{ID}.txt"); let content = record(ID, "Synthetic phone entry");
        fs::write(root.join(&name), &content).unwrap();
        fs::write(root.join("unrelated.txt"), "Keep this file").unwrap();
        let entries = read_batch(&root, &mut 0).unwrap();
        assert_eq!(entries.len(), 1); assert_eq!(entries[0].name, name);
        assert_eq!(entries[0].content, content);
        assert!(!acknowledge(&root, &name, &record(ID, "Different content")).unwrap());
        assert!(!acknowledge(&root, &name, &record("22222222-2222-4222-8222-222222222222", "Wrong ID")).unwrap());
        assert!(acknowledge(&root, &name, &content).unwrap());
        assert!(!root.join(name).exists());
        assert_eq!(fs::read_to_string(root.join("unrelated.txt")).unwrap(), "Keep this file");
    }

    #[test]
    fn reminder_receipt_is_acknowledged_independently_of_the_original() {
        let temp = TestDirectory::new();
        let root = temp.captures();
        let name = format!("{ID}.reminder.json");
        let content = json!({"id": ID, "remindAt": "2026-12-02T10:00:00+08:00"}).to_string();
        let original = record(ID, "Saved original");
        fs::write(root.join(NAME), &original).unwrap();
        fs::write(root.join(&name), &content).unwrap();
        assert_eq!(read_batch(&root, &mut 0).unwrap().len(), 2);
        assert!(!acknowledge(&root, &name, &original).unwrap());
        assert!(!valid_record(NAME, &content));
        assert!(!valid_record(&name, &content.replace(ID, "00000000-0000-4000-8000-000000000001")));
        assert!(!valid_record(&name, &content.replace("10:00:00+08:00", "10:00:00")));
        assert!(!valid_record(&name, &json!({"id":ID,"remindAt":"2026-12-02T10:00:00Z","text":"unrelated"}).to_string()));
        assert!(acknowledge(&root, &name, &content).unwrap());
        let inferred = format!("{ID}.reminder.txt");
        fs::write(root.join(&inferred), &content).unwrap();
        assert!(acknowledge(&root, &inferred, &content).unwrap());
        assert_eq!(fs::read_to_string(root.join(NAME)).unwrap(), original);
    }

    #[test]
    fn acknowledgement_requires_matching_id_and_valid_zoned_dates() {
        assert!(valid_record(NAME, &record(ID, "Synthetic capture")));
        for date in ["T", "2026-11-08T12:00:00", "2026-11-08T25:00:00Z", "2026-02-30T12:00:00Z", "2026-11-08T12:00:00+24:00"] {
            let mut value: serde_json::Value = serde_json::from_str(&record(ID, "Synthetic capture")).unwrap();
            value["createdAt"] = json!(date);
            assert!(!valid_record(NAME, &value.to_string()));
        }
        assert!(!valid_record(NAME, &record("22222222-2222-4222-8222-222222222222", "Other ID")));
    }

    #[test]
    fn exact_ack_keeps_changed_invalid_and_unrelated_files() {
        let temp = TestDirectory::new(); let root = temp.captures();
        let original = record(ID, "Original"); let changed = record(ID, "Changed");
        fs::write(root.join(NAME), &changed).unwrap();
        assert!(!acknowledge(&root, NAME, &original).unwrap());
        assert_eq!(fs::read_to_string(root.join(NAME)).unwrap(), changed);
        fs::write(root.join(NAME), "{partial").unwrap();
        assert!(!acknowledge(&root, NAME, "{partial").unwrap());
        assert!(root.join(NAME).exists());
        fs::write(root.join(NAME), &original).unwrap();
        fs::write(root.join("unrelated.txt"), "keep").unwrap();
        assert!(acknowledge(&root, NAME, &original).unwrap());
        assert_eq!(fs::read_to_string(root.join("unrelated.txt")).unwrap(), "keep");
    }

    #[test]
    fn replacement_during_ack_remains_recoverable_in_processing_queue() {
        let temp = TestDirectory::new(); let root = temp.captures();
        let original = record(ID, "Original"); let changed = record(ID, "Changed during acknowledgement");
        fs::write(root.join(NAME), &original).unwrap();
        let result = acknowledge_with_hook(&root, NAME, &original, || fs::write(root.join(NAME), &changed).unwrap()).unwrap();
        assert!(!result);
        let records = read_batch(&root, &mut 0).unwrap();
        assert_eq!(records.len(), 1); assert_eq!(records[0].name, NAME); assert_eq!(records[0].content, changed);
        assert!(acknowledge(&root, NAME, &changed).unwrap());
        assert!(read_batch(&root, &mut 0).unwrap().is_empty());
    }

    #[test]
    fn concurrent_new_capture_is_not_overwritten_by_ack() {
        let temp = TestDirectory::new(); let root = temp.captures();
        let original = record(ID, "Original"); fs::write(root.join(NAME), &original).unwrap();
        let other_id = "22222222-2222-4222-8222-222222222222"; let other_name = format!("{other_id}.json");
        let other = record(other_id, "Concurrent phone capture");
        assert!(acknowledge_with_hook(&root, NAME, &original, || fs::write(root.join(&other_name), &other).unwrap()).unwrap());
        assert_eq!(fs::read_to_string(root.join(other_name)).unwrap(), other);
    }

    #[test]
    fn malformed_files_are_visible_and_round_robin_batches_do_not_starve() {
        let temp = TestDirectory::new(); let root = temp.captures();
        for index in 0..201 { fs::write(root.join(format!("{index:08x}-1111-4111-8111-111111111111.json")), "{partial").unwrap(); }
        let mut cursor = 0; let first = read_batch(&root, &mut cursor).unwrap();
        let second = read_batch(&root, &mut cursor).unwrap();
        assert_eq!(first.len(), 200); assert_eq!(second.len(), 200);
        assert!(second.iter().any(|entry| !first.iter().any(|old| old.name == entry.name)));
        assert!(first.iter().all(|entry| entry.content == "{partial"));
    }

    #[test]
    fn oversize_future_captures_remain_unreported_even_when_version_follows_the_limit() {
        let temp = TestDirectory::new();
        let root = temp.captures();
        let padding = "x".repeat(LIMIT as usize);
        for (name, content) in [
            (NAME.to_owned(), format!(r#"{{"version":2,"text":"{padding}"}}"#)),
            (format!("{ID}.reminder.json"), format!(r#"{{"future":"{padding}","version":2}}"#)),
        ] {
            fs::write(root.join(&name), &content).unwrap();
            assert!(read_batch(&root, &mut 0).unwrap().is_empty());
            assert_eq!(fs::read(root.join(name)).unwrap(), content.as_bytes());
        }
    }

    #[test]
    fn otherwise_valid_long_v1_captures_wait_silently_after_repeated_scans() {
        let dir = TestDirectory::new();
        let root = dir.captures();
        for (suffix, body) in [("json", "文".repeat(8_001)), ("txt", "文".repeat(21_000)),
                               ("txt", format!("{}a", "🍎".repeat(4_000)))] {
            let name = format!("{ID}.{suffix}");
            let content = record(ID, &body);
            assert!(content.len() < LIMIT as usize);
            fs::write(root.join(&name), &content).unwrap();
            for _ in 0..2 {
                assert!(read_batch(&root, &mut 0).unwrap().is_empty(), "long v1 was returned for import");
                assert!(!acknowledge(&root, &name, &content).unwrap());
                assert_eq!(fs::read(root.join(&name)).unwrap(), content.as_bytes());
            }
            fs::remove_file(root.join(name)).unwrap();
        }
    }

    #[test]
    fn deferring_long_text_preserves_the_boundary_and_exposes_malformed_files() {
        let dir = TestDirectory::new();
        let root = dir.captures();
        let long = "文".repeat(8_001);
        let wrong_id = record("22222222-2222-4222-8222-222222222222", &long);
        for (name, content) in [
            (NAME.to_owned(), record(ID, &"🍎".repeat(4_000))),
            (NAME.to_owned(), wrong_id),
            (NAME.to_owned(), record(ID, &long).replace("12:00:00+08:00", "99:00:00+08:00")),
            (format!("{ID}.reminder.json"), json!({"id":ID,"remindAt":"2026-12-02T10:00:00Z","text":long}).to_string()),
        ] {
            fs::write(root.join(&name), &content).unwrap();
            let batch = read_batch(&root, &mut 0).unwrap();
            assert_eq!(batch.len(), 1);
            assert_eq!(batch[0].content, content);
            fs::remove_file(root.join(name)).unwrap();
        }
    }

    #[test]
    fn oversized_v1_capture_with_version_before_text_is_retained_without_an_issue() {
        let dir = TestDirectory::new();
        let root = dir.captures();
        let body = "文".repeat(23_000);
        // Capture and Reminder share this generated body. remindAt is appended after JSON conversion.
        let content = format!(r#"{{"kind": "todoball.capture", "version": 1, "id": "{ID}", "text": "{body}", "createdAt": "2026-12-01T09:00:00+08:00", "appleReminder": false,"remindAt":null}}"#);
        assert!(content.len() > LIMIT as usize);
        let file = root.join(NAME);
        fs::write(&file, &content).unwrap();
        for _ in 0..2 {
            assert!(read_batch(&root, &mut 0).unwrap().is_empty(), "oversized v1 reached the importer");
            assert!(!acknowledge(&root, NAME, &content).unwrap());
            assert_eq!(fs::read(&file).unwrap(), content.as_bytes());
        }
    }

    #[test]
    fn oversize_content_is_not_sent_or_acknowledged() {
        let temp = TestDirectory::new(); let root = temp.captures();
        fs::write(root.join(NAME), vec![b'a'; LIMIT as usize + 1]).unwrap();
        assert_eq!(read_batch(&root, &mut 0).unwrap()[0].content, "");
        assert!(!acknowledge(&root, NAME, "").unwrap()); assert!(root.join(NAME).exists());
    }

    #[cfg(unix)]
    #[test]
    fn file_and_directory_symlinks_are_rejected_without_reading_targets() {
        use std::os::unix::fs::symlink;
        let temp = TestDirectory::new(); let root = temp.captures();
        let secret = temp.0.join("outside.json"); fs::write(&secret, record(ID, "Outside")).unwrap();
        symlink(&secret, root.join(NAME)).unwrap();
        assert_eq!(read_batch(&root, &mut 0).unwrap()[0].content, "");
        assert!(!acknowledge(&root, NAME, &record(ID, "Outside")).unwrap()); assert!(secret.exists());
        symlink(&temp.0, root.join(PROCESSING)).unwrap();
        assert!(candidates(&root).is_err());
    }
}
