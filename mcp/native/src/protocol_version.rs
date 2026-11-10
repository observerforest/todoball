//! Content fingerprints are derived on read, independent of persisted write revisions.
use sha2::{Digest, Sha256};

pub fn content_version(language: &str, full: &str, notes: &str, auto_collect: bool) -> String {
    // The same UTF-8 JSON tuple is hashed by the JavaScript reference server.
    // Raw notes distinguish an empty value from notes equal to the UI's empty placeholder.
    let payload = serde_json::to_vec(&(language, full, notes, auto_collect)).expect("protocol strings serialize");
    let digest = Sha256::digest(payload);
    digest.iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundled_rule_changes_invalidate_content_without_a_personal_revision() {
        let original = content_version("zh", "Original rule\nFixture notes", "Fixture notes", false);
        assert_eq!(original, content_version("zh", "Original rule\nFixture notes", "Fixture notes", false));
        assert_ne!(original, content_version("zh", "Updated rule\nFixture notes", "Fixture notes", false));
    }
}
