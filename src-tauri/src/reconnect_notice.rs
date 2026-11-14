//! Installer metadata only; never reads or modifies the user's task directory.
use std::path::Path;

pub fn read_version(resources: &Path, current: &str) -> Option<String> {
    #[derive(serde::Deserialize)]
    struct Marker { version: String }
    let marker = resources.join("mcp/reconnect-notice.json");
    let metadata = std::fs::symlink_metadata(&marker).ok()?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > 256 { return None; }
    let value: Marker = serde_json::from_str(&std::fs::read_to_string(marker).ok()?).ok()?;
    (value.version == current).then_some(value.version)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, time::{SystemTime, UNIX_EPOCH}};

    #[test]
    fn only_current_upgrade_marker_produces_a_notice() {
        let root = std::env::temp_dir().join(format!("todoball-reconnect-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(root.join("mcp")).unwrap();
        let marker = root.join("mcp/reconnect-notice.json");
        assert_eq!(read_version(&root, "0.6.0-2"), None);
        for contents in ["broken", "{\"version\":3}", "{\"version\":\"0.6.0-1\"}"] {
            fs::write(&marker, contents).unwrap();
            assert_eq!(read_version(&root, "0.6.0-2"), None);
        }
        fs::write(&marker, "{\"version\":\"0.6.0-2\"}").unwrap();
        assert_eq!(read_version(&root, "0.6.0-2"), Some("0.6.0-2".into()));
        fs::write(&marker, "x".repeat(4096)).unwrap();
        assert_eq!(read_version(&root, "0.6.0-2"), None);
        fs::remove_dir_all(root).unwrap();
    }
}
