//! Installer metadata only; never reads or modifies the user's task directory.
mod model;
pub use model::Notice;
#[cfg(any(windows, test))]
use std::{io::Read, path::Path};

#[cfg(any(windows, test))]
pub fn read_notice(resources: &Path, current: &str) -> Option<Notice> {
    let marker = resources.join("mcp/reconnect-notice.json");
    let metadata = std::fs::symlink_metadata(&marker).ok()?;
    if !metadata.is_file() || metadata.file_type().is_symlink() { return None; }
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(windows)] {
        use std::os::windows::fs::OpenOptionsExt;
        // FILE_FLAG_OPEN_REPARSE_POINT; inspect the opened leaf, never its link target.
        options.custom_flags(0x0020_0000).share_mode(1);
    }
    let file = options.open(marker).ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > model::MAX_BYTES as u64 { return None; }
    #[cfg(windows)] {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 { return None; }
    }
    let mut bytes = Vec::new();
    file.take(model::MAX_BYTES as u64 + 1).read_to_end(&mut bytes).ok()?;
    let notice = Notice::decode(&bytes, current, None)?;
    (notice.terminated_count > 0).then_some(notice)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs, path::PathBuf, time::{SystemTime, UNIX_EPOCH}};
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let root = std::env::temp_dir().join(format!("todoball-reconnect-{}-{}", std::process::id(), SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos()));
            fs::create_dir_all(root.join("mcp")).unwrap(); Self(root)
        }
        fn write(&self, bytes: &[u8]) { fs::write(self.0.join("mcp/reconnect-notice.json"), bytes).unwrap(); }
    }
    impl Drop for Fixture { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
    #[test]
    fn a_version_or_zero_terminations_does_not_prove_an_interrupted_connection() {
        let fixture = Fixture::new();
        for contents in [
            r#"{"version":"0.6.0-6"}"#,
            r#"{"version":"0.6.0-6","installId":"0123456789abcdef0123456789abcdef","terminatedCount":0,"parentNames":[]}"#,
        ] {
            fixture.write(contents.as_bytes());
            assert_eq!(read_notice(&fixture.0, "0.6.0-6"), None);
        }
    }
    #[test]
    fn only_current_complete_interruption_events_reach_the_frontend() {
        let fixture = Fixture::new();
        assert_eq!(read_notice(&fixture.0, "0.6.0-6"), None);
        let mut notice = Notice { version: "0.6.0-6".into(), install_id: "0123456789abcdef0123456789abcdef".into(), terminated_count: 2, parent_names: vec![Some("WorkBuddy.exe".into()), None] };
        fixture.write(&serde_json::to_vec(&notice).unwrap());
        assert_eq!(read_notice(&fixture.0, "0.6.0-6"), Some(notice.clone()));
        assert_eq!(read_notice(&fixture.0, "0.6.0-5"), None);
        notice.install_id = "fedcba9876543210fedcba9876543210".into();
        fixture.write(&serde_json::to_vec(&notice).unwrap());
        assert_eq!(read_notice(&fixture.0, "0.6.0-6"), Some(notice));
        fixture.write(&vec![b'x'; model::MAX_BYTES + 1]);
        assert_eq!(read_notice(&fixture.0, "0.6.0-6"), None);
    }
    #[cfg(unix)]
    #[test]
    fn a_link_marker_is_not_read() {
        let fixture = Fixture::new();
        fs::write(fixture.0.join("synthetic.json"), b"{}").unwrap();
        std::os::unix::fs::symlink(fixture.0.join("synthetic.json"), fixture.0.join("mcp/reconnect-notice.json")).unwrap();
        assert_eq!(read_notice(&fixture.0, "0.6.0-6"), None);
    }
}
