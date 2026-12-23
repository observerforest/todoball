//! A main-window read admits a single bounded batch. Every acknowledgement
//! rechecks both sources under the task lock; no failed write is replayed here.
use super::storage_source::{self as source, files, pending, UNAVAILABLE};
use serde::Deserialize;
use serde_json::{value::RawValue, Value};
use std::collections::HashMap;
use std::ffi::CString;
use std::fs::{File, OpenOptions};
use std::os::fd::AsRawFd;
use std::os::unix::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

const CONFLICT: &str = "pending_conflict";
const WINDOW: Duration = Duration::from_secs(30);

#[derive(Default)]
pub(super) struct Batch(Option<Session>);

struct Session {
    started: Instant,
    wall: SystemTime,
    selected: Option<PathBuf>,
    cloud: File,
    tasks: File,
    queue: File,
    entries: HashMap<String, (File, Value)>,
}

fn hold(path: &Path, folder: bool) -> Result<File, String> {
    let flags = libc::O_NOFOLLOW | libc::O_NONBLOCK | if folder { libc::O_DIRECTORY } else { 0 };
    OpenOptions::new().read(true).custom_flags(flags).open(path).map_err(|_| UNAVAILABLE.into())
}

fn verify(file: &File, meta: &std::fs::Metadata) -> Result<(), String> {
    if files::same(meta, &file.metadata().map_err(|_| UNAVAILABLE)?) { Ok(()) }
    else { Err(CONFLICT.into()) }
}

impl Batch {
    pub(super) fn begin(&mut self, home: &Path, cloud: &Path) -> Result<Vec<Value>, String> {
        self.0 = None;
        if !source::is_cloud(home, cloud) { return Ok(vec![]); }
        let started = Instant::now();
        let wall = SystemTime::now();
        let Some(queue) = pending::root(home, false)? else { return Ok(vec![]); };
        let _lock = source::task_lock(home)?;
        let items = source::read_pending(home)?;
        if items.is_empty() { return Ok(items); }
        match source::check(home, cloud) {
            Err(e) if e == source::OFFLINE => return Ok(items),
            result => result?,
        }
        let mut session = Session {
            started, wall, selected: source::remembered(home)?,
            cloud: hold(cloud, true)?, tasks: hold(&cloud.join("todos.json"), false)?,
            queue: hold(&queue, true)?, entries: HashMap::new(),
        };
        for item in &items {
            let name = pending::name(item)?;
            let path = queue.join(&name);
            let file = hold(&path, false)?;
            session.validate_item(home, cloud, &path, &file, item)?;
            session.entries.insert(name, (file, item.clone()));
        }
        self.0 = Some(session);
        Ok(items)
    }

    pub(super) fn commit(&mut self, home: &Path, cloud: &Path, item: &Value, expected: &str, view: &str) -> Result<(), String> {
        // Taking the session invalidates the entire batch on every error path.
        let mut session = self.0.take().ok_or(CONFLICT)?;
        let _lock = source::task_lock(home)?;
        session.commit(home, cloud, item, expected, view)?;
        if !session.entries.is_empty() { self.0 = Some(session); }
        Ok(())
    }

    #[cfg(test)]
    pub(super) fn age_for_test(&mut self, elapsed: Duration) {
        if let Some(session) = self.0.as_mut() { session.wall -= elapsed; }
    }
}

impl Session {
    fn validate(&self, home: &Path, cloud: &Path) -> Result<(), String> {
        if self.started.elapsed() >= WINDOW || self.wall.elapsed().map_err(|_| CONFLICT)? >= WINDOW
            || !source::is_cloud(home, cloud) || source::remembered(home)? != self.selected {
            return Err(CONFLICT.into());
        }
        source::check(home, cloud)?;
        verify(&self.cloud, &files::directory(home, cloud)?.ok_or(CONFLICT)?)?;
        verify(&self.tasks, &files::regular(&cloud.join("todos.json"))?.ok_or(CONFLICT)?)?;
        let queue = pending::root(home, false)?.ok_or(CONFLICT)?;
        verify(&self.queue, &files::directory(home, &queue)?.ok_or(CONFLICT)?)
    }

    fn validate_item(&self, home: &Path, cloud: &Path, path: &Path, file: &File, item: &Value) -> Result<(), String> {
        self.validate(home, cloud)?;
        verify(file, &files::regular(path)?.ok_or(CONFLICT)?)?;
        if pending::read(path)?.as_ref() != Some(item) { return Err(CONFLICT.into()); }
        Ok(())
    }

    fn commit(&mut self, home: &Path, cloud: &Path, item: &Value, expected: &str, view: &str) -> Result<(), String> {
        let name = pending::name(item)?;
        let (file, original) = self.entries.remove(&name).ok_or(CONFLICT)?;
        if original != *item { return Err(CONFLICT.into()); }
        let path = home.join(pending::PENDING).join(&name);
        self.validate_item(home, cloud, &path, &file, item)?;
        let tasks = cloud.join("todos.json");
        let text = cloud.join("TodoBall.txt");
        let old_view = view_snapshot(&text)?;
        matches_bytes(&tasks, expected.as_bytes())?;
        let next = append(expected, item)?;
        if let Some(next) = &next {
            let meta = self.tasks.metadata().map_err(|_| CONFLICT)?;
            self.tasks = files::publish_checked(home, &tasks, next.as_bytes(), Some((&meta, expected.as_bytes())),
                || self.validate_item(home, cloud, &path, &file, item).is_ok())?;
        }
        let saved = next.as_deref().unwrap_or(expected).as_bytes();
        self.validate_item(home, cloud, &path, &file, item)?;
        matches_bytes(&tasks, saved)?;
        let before = old_view.as_ref().map(|(meta, bytes)| (meta, bytes.as_slice()));
        let current_view = files::publish_checked(home, &text, view.as_bytes(), before, || {
            self.validate_item(home, cloud, &path, &file, item).is_ok()
                && matches_bytes(&tasks, saved).is_ok() && view_available(&text)
        })?;
        let receipt = || {
            self.validate(home, cloud)?;
            verify(&current_view, &files::regular(&text)?.ok_or(CONFLICT)?)?;
            matches_bytes(&tasks, saved)?;
            matches_bytes(&text, view.as_bytes())?;
            self.validate(home, cloud)
        };
        receipt()?;
        self.validate_item(home, cloud, &path, &file, item)?;
        self.discard(&path, &name, &file, item, receipt)
    }

    /// Claim the exact item before removal. A last-moment replacement is restored
    /// at most once, without overwriting a newly created pending capture.
    fn discard(&self, path: &Path, name: &str, file: &File, item: &Value, receipt: impl Fn() -> Result<(), String>) -> Result<(), String> {
        let dir = self.queue.as_raw_fd();
        let original = files::read(path, pending::LIMIT, true)?.ok_or(CONFLICT)?;
        if serde_json::from_slice::<Value>(&original).as_ref().ok() != Some(item) { return Err(CONFLICT.into()); }
        verify(file, &files::regular(path)?.ok_or(CONFLICT)?)?;
        let source = CString::new(name).map_err(|_| CONFLICT)?;
        let stage = CString::new(format!(".{name}.{:x}.tmp", unsafe { libc::arc4random() })).map_err(|_| CONFLICT)?;
        let claimed = path.with_file_name(stage.to_str().map_err(|_| CONFLICT)?);
        let move_one = |from: &CString, to: &CString| unsafe {
            libc::renameatx_np(dir, from.as_ptr(), dir, to.as_ptr(), libc::RENAME_EXCL)
        } == 0;
        if !move_one(&source, &stage) { return Err(CONFLICT.into()); }
        let result = (|| {
            receipt()?;
            verify(file, &files::regular(&claimed)?.ok_or(CONFLICT)?)?;
            if files::read(&claimed, pending::LIMIT, true)?.as_ref() != Some(&original) {
                return Err(CONFLICT.into());
            }
            if unsafe { libc::unlinkat(dir, stage.as_ptr(), 0) } != 0 { return Err(CONFLICT.into()); }
            Ok(())
        })();
        if result.is_err() { move_one(&stage, &source); }
        result
    }
}

fn matches_bytes(path: &Path, expected: &[u8]) -> Result<(), String> {
    if files::read(path, expected.len() as u64, false)?.as_deref() == Some(expected) { Ok(()) }
    else { Err(CONFLICT.into()) }
}

fn view_available(path: &Path) -> bool {
    matches!(files::regular(&path.with_file_name(".TodoBall.txt.icloud")), Ok(None))
}

fn view_snapshot(path: &Path) -> Result<Option<(std::fs::Metadata, Vec<u8>)>, String> {
    if !view_available(path) { return Err(CONFLICT.into()); }
    let Some(meta) = files::regular(path)? else { return Ok(None); };
    let bytes = files::read(path, meta.len(), false)?.ok_or(CONFLICT)?;
    Ok(Some((meta, bytes)))
}

#[derive(Deserialize)]
struct Document<'a> {
    #[serde(borrow)]
    items: &'a RawValue,
}

#[derive(Deserialize)]
struct Row<'a> {
    #[serde(borrow)]
    id: Option<&'a RawValue>,
}

/// Insert only at the end of the original items array. Keep the remaining bytes
/// intact, including opaque extensions and numbers outside JSON Number's range.
fn append(raw: &str, item: &Value) -> Result<Option<String>, String> {
    crate::task_schema::check_version(raw)?;
    let document: Document = serde_json::from_str(raw).map_err(|_| CONFLICT)?;
    let array = document.items.get();
    let rows: Vec<&RawValue> = serde_json::from_str(array).map_err(|_| CONFLICT)?;
    let id = item["id"].as_str().ok_or(CONFLICT)?;
    let mut found = false;
    for row in &rows {
        if !row.get().starts_with('{') { continue; }
        let row_id = serde_json::from_str::<Row>(row.get()).map_err(|_| CONFLICT)?.id;
        let Some(key) = row_id else { continue; };
        if key.get() != id && serde_json::from_str::<String>(key.get()).ok().as_deref() != Some(id) { continue; }
        if found || serde_json::from_str::<Value>(row.get()).as_ref().ok() != Some(item) { return Err(CONFLICT.into()); }
        found = true;
    }
    if found { return Ok(None); }
    let offset = (array.as_ptr() as usize).checked_sub(raw.as_ptr() as usize).ok_or(CONFLICT)?;
    let end = offset + array.len() - 1;
    if raw.as_bytes().get(end) != Some(&b']') { return Err(CONFLICT.into()); }
    let mut next = raw.to_owned();
    let comma = if rows.is_empty() { "" } else { "," };
    next.insert_str(end, &format!("{comma}{item}"));
    Ok(Some(next))
}
