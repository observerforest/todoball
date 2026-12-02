//! Shared desktop task files, written by atomic replacement with unique staging names.
use std::{fs, path::{Path, PathBuf}};
use serde_json::Value;
use crate::task_document::{self, TaskDocument};

pub struct Store { pub directory: PathBuf }

pub fn write_atomic(path: &Path, content: &str) -> Result<(), String> {
    let parent = path.parent().ok_or("invalid data path")?;
    let name = path.file_name().ok_or("invalid data path")?.to_string_lossy();
    let temporary = parent.join(format!(".{name}.mcp.{}.tmp", uuid::Uuid::new_v4()));
    let result = fs::write(&temporary, content).and_then(|_| fs::rename(&temporary, path));
    if result.is_err() { let _ = fs::remove_file(&temporary); }
    result.map_err(|error| error.to_string())
}

impl Store {
    pub fn read(&self) -> Result<Vec<Value>, String> {
        Ok(self.snapshot()?.items)
    }

    pub fn check_protocol_access(&self) -> Result<(), String> {
        // Other task errors do not prevent reading or repairing the separate protocol.
        if fs::read_to_string(self.directory.join("todos.json")).is_ok_and(|raw| task_document::requires_update(&raw)) {
            return Err(task_document::NEWER.into());
        }
        Ok(())
    }

    fn snapshot(&self) -> Result<TaskDocument, String> {
        let file = self.directory.join("todos.json");
        match fs::read_to_string(&file) {
            Ok(raw) => TaskDocument::parse(&raw).map_err(|error| {
                if error == task_document::NEWER { error } else { format!("读不了 {}：{error}", file.display()) }
            }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if self.directory.join(".todos.json.icloud").exists() { return Err("task_data_not_ready: iCloud 中的待办尚未下载，请先打开 TodoBall。".into()); }
                Ok(TaskDocument::default())
            }
            Err(error) => Err(format!("读不了 {}：{error}", file.display())),
        }
    }

    /// Re-read before applying and merging changes, preserving desktop edits and tombstones.
    pub fn update(&self, operation: impl FnOnce(&mut Vec<Value>) -> Result<Value, String>) -> Result<Value, String> {
        self.update_with_home(&crate::paths::home_directory()?, operation)
    }

    fn update_with_home(&self, home: &Path, operation: impl FnOnce(&mut Vec<Value>) -> Result<Value, String>) -> Result<Value, String> {
        let _lock = crate::protocol_lock::acquire_tasks(home)?;
        let mut items = self.read()?;
        let result = operation(&mut items)?;
        let current = self.snapshot()?;
        let now = crate::time::now();
        let merged = crate::domain::merge(&current.items, &items, now);
        fs::create_dir_all(&self.directory).map_err(|error| error.to_string())?;
        write_atomic(&self.directory.join("todos.json"), &current.serialize(&merged).map_err(|error| error.to_string())?)?;
        write_atomic(&self.directory.join("TodoBall.txt"), &crate::domain::view_text(&merged, now))?;
        // A successful new view permits repeatable cleanup of the exact legacy name.
        // Never fail an already-persisted task merely because cleanup must wait.
        let _ = fs::remove_file(self.directory.join("待办.txt"));
        Ok(result)
    }
}

pub fn find_item<'a>(items: &'a mut [Value], id: &str) -> Result<&'a mut Value, String> {
    items.iter_mut().find(|item| item["id"] == id && crate::domain::visible(item))
        .ok_or_else(|| format!("没有 id 为 {id} 的待办。先用 list_todos 查一下。"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn fixture() -> PathBuf {
        let root = std::env::temp_dir().join(format!("float-native-tasks-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&root).unwrap(); root
    }
    #[test]
    fn a_busy_task_lock_prevents_even_running_the_mutation() {
        let home = fixture(); let store = Store { directory: home.join("data") };
        let lock = crate::protocol_lock::acquire_tasks(&home).unwrap();
        let result = store.update_with_home(&home, |_| panic!("busy writer must not run"));
        assert_eq!(result, Err("data_busy".into()));
        assert!(!store.directory.exists()); drop(lock);
        store.update_with_home(&home, |_| Ok(json!(true))).unwrap();
        fs::remove_dir_all(home).unwrap();
    }
    #[test]
    fn failed_operation_releases_lock_without_writing() {
        let home = fixture(); let store = Store { directory: home.join("data") };
        assert_eq!(store.update_with_home(&home, |_| Err("invalid change".into())), Err("invalid change".into()));
        assert!(!store.directory.exists());
        assert!(crate::protocol_lock::acquire_tasks(&home).is_ok());
        fs::remove_dir_all(home).unwrap();
    }
}
