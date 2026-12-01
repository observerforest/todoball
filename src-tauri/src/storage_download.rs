use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;

#[derive(Default)]
pub(super) struct Downloads {
    active: Arc<Mutex<HashSet<PathBuf>>>,
}

impl Downloads {
    pub(super) fn request(&self, path: &Path, helper: &Path) {
        let mut active = self.active.lock().unwrap_or_else(|e| e.into_inner());
        if !active.insert(path.to_owned()) {
            return;
        }
        drop(active);

        let active = Arc::clone(&self.active);
        let target = path.to_owned();
        let helper = helper.to_owned();
        // Start the waiter before the child so a thread creation failure cannot orphan it.
        let worker = thread::Builder::new().spawn(move || {
            let _ = Command::new(helper)
                .arg("download")
                .arg(&target)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
            active.lock().unwrap_or_else(|e| e.into_inner()).remove(&target);
        });
        if worker.is_err() {
            self.active.lock().unwrap_or_else(|e| e.into_inner()).remove(path);
        }
    }
}

#[cfg(test)]
#[path = "storage_download_tests.rs"]
mod tests;
