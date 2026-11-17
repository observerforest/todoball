//! Bounded installer metadata shared by the writer and desktop reader.
pub const MAX_BYTES: usize = 64 * 1024;
pub const MAX_PROCESSES: usize = 64;

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Notice {
    pub version: String,
    pub install_id: String,
    pub terminated_count: u32,
    pub parent_names: Vec<Option<String>>,
}

pub fn valid_parent_name(name: &str) -> bool {
    !name.is_empty() && name.encode_utf16().count() <= 260
        && !name.ends_with(['.', ' ']) && name != "." && name != ".."
        && !name.chars().any(|c| c.is_control() || "\\/:*?\"<>|".contains(c))
}

impl Notice {
    pub fn valid(&self, current: &str, install_id: Option<&str>) -> bool {
        self.version == current && self.version.len() <= 128
            && self.install_id.len() == 32 && self.install_id.bytes().all(|b| b.is_ascii_hexdigit())
            && install_id.is_none_or(|id| self.install_id == id)
            && self.terminated_count as usize <= MAX_PROCESSES
            && self.terminated_count as usize == self.parent_names.len()
            && self.parent_names.iter().all(|name| name.as_deref().is_none_or(valid_parent_name))
    }

    pub fn decode(bytes: &[u8], current: &str, install_id: Option<&str>) -> Option<Self> {
        if bytes.len() > MAX_BYTES { return None; }
        let value: Self = serde_json::from_slice(bytes).ok()?;
        value.valid(current, install_id).then_some(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn notice() -> Notice { Notice { version: "0.6.0-6".into(), install_id: "0123456789abcdef0123456789abcdef".into(), terminated_count: 1, parent_names: vec![Some("WorkBuddy.exe".into())] } }
    #[test]
    fn metadata_is_bound_to_an_installation_event_and_actual_process_count() {
        let value = notice();
        assert!(value.valid("0.6.0-6", Some(&value.install_id)));
        assert!(!value.valid("0.6.0-6", Some("fedcba9876543210fedcba9876543210")));
        assert!(!value.valid("0.6.0-5", None));
        let mut zero = value.clone(); zero.terminated_count = 0; zero.parent_names.clear();
        assert!(zero.valid("0.6.0-6", None));
        let mut bad = value.clone(); bad.terminated_count = 2;
        assert!(!bad.valid("0.6.0-6", None));
        bad = value.clone(); bad.parent_names = vec![None];
        assert!(bad.valid("0.6.0-6", None));
        for name in ["", "../WorkBuddy.exe", "C:\\WorkBuddy.exe", "bad\n.exe", "bad:", "bad."] {
            bad.parent_names = vec![Some(name.into())]; assert!(!bad.valid("0.6.0-6", None));
        }
    }
    #[test]
    fn large_unicode_reports_are_complete_without_nsis_string_transport() {
        let mut value = notice(); value.terminated_count = 64;
        value.parent_names = vec![Some(format!("{}.exe", "客".repeat(250))); 64];
        let bytes = serde_json::to_vec(&value).unwrap();
        assert!(bytes.len() > 8192 && bytes.len() < MAX_BYTES);
        assert_eq!(Notice::decode(&bytes, "0.6.0-6", Some(&value.install_id)), Some(value));
        assert!(Notice::decode(&vec![b' '; MAX_BYTES + 1], "0.6.0-6", None).is_none());
    }
    #[test]
    fn legacy_incomplete_and_unexpected_reports_are_rejected() {
        assert!(Notice::decode(br#"{"version":"0.6.0-6"}"#, "0.6.0-6", None).is_none());
        let mut json = serde_json::to_value(notice()).unwrap(); json["extra"] = true.into();
        assert!(Notice::decode(&serde_json::to_vec(&json).unwrap(), "0.6.0-6", None).is_none());
        let bytes = serde_json::to_vec(&notice()).unwrap();
        assert!(Notice::decode(&bytes[..bytes.len()-1], "0.6.0-6", None).is_none());
    }
}
