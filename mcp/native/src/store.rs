//! Shared desktop task files, written by atomic replacement with unique staging names.
use std::{fs, path::{Path, PathBuf}};
use serde_json::{Value, json};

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
        let file = self.directory.join("todos.json");
        match fs::read_to_string(&file) {
            Ok(raw) => {
                let value: Value = serde_json::from_str(&raw).map_err(|error| format!("读不了 {}：{error}", file.display()))?;
                let items = value["items"].as_array().ok_or_else(|| format!("读不了 {}：invalid task data", file.display()))?;
                Ok(crate::domain::normalize(items))
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                if self.directory.join(".todos.json.icloud").exists() { return Err("task_data_not_ready: iCloud 中的待办尚未下载，请先打开 Float Todo。".into()); }
                Ok(vec![])
            }
            Err(error) => Err(format!("读不了 {}：{error}", file.display())),
        }
    }

    /// Re-read before applying and merging changes, preserving desktop edits and tombstones.
    pub fn update(&self, operation: impl FnOnce(&mut Vec<Value>) -> Result<Value, String>) -> Result<Value, String> {
        let mut items = self.read()?;
        let result = operation(&mut items)?;
        let current = self.read()?;
        let now = crate::time::now();
        let merged = crate::domain::merge(&current, &items, now);
        fs::create_dir_all(&self.directory).map_err(|error| error.to_string())?;
        write_atomic(&self.directory.join("todos.json"), &serde_json::to_string_pretty(&json!({"version":1,"items":merged})).map_err(|error| error.to_string())?)?;
        write_atomic(&self.directory.join("待办.txt"), &crate::domain::view_text(&merged, now))?;
        Ok(result)
    }
}

pub fn find_item<'a>(items: &'a mut [Value], id: &str) -> Result<&'a mut Value, String> {
    items.iter_mut().find(|item| item["id"] == id && crate::domain::visible(item))
        .ok_or_else(|| format!("没有 id 为 {id} 的待办。先用 list_todos 查一下。"))
}
