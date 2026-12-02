//! Only bounded UI flags cross from the capture webview; drafts stay in its memory.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Report {
    pub active: bool,
    pub pending: bool,
    pub has_draft: bool,
    #[serde(default)]
    pub has_submitted: bool,
    pub saved: bool,
}

impl Report {
    pub fn valid(self) -> bool {
        !(self.has_submitted && !self.has_draft || self.saved && (self.active || self.pending || self.has_draft) || !self.active && self.pending)
    }
}

pub fn can_report(caller: &str, generation: Option<u32>, current: Option<u32>, report: Report) -> bool {
    caller == "quick-capture" && generation.is_some() && generation == current && report.valid()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_current_capture_can_report_and_saving_cannot_be_closed_or_claimed_saved() {
        let saved = Report { saved: true, ..Report::default() };
        assert!(can_report("quick-capture", Some(2), Some(2), saved));
        assert!(!can_report("main", Some(2), Some(2), saved));
        assert!(!can_report("quick-capture", Some(1), Some(2), saved));
        assert!(!can_report("quick-capture", None, None, saved));
        assert!(!can_report("quick-capture", Some(2), None, saved));
        assert!(!can_report("quick-capture", Some(2), Some(2), Report { pending: true, ..saved }));
        assert!(!can_report("quick-capture", Some(2), Some(2), Report { has_draft: true, ..saved }));
        assert!(!can_report("quick-capture", Some(2), Some(2), Report { active: true, ..saved }));
        assert!(can_report("quick-capture", Some(2), Some(2), Report { active: true, pending: true, has_draft: true, saved: false, ..Report::default() }));
        assert!(can_report("quick-capture", Some(2), Some(2), Report { has_draft: true, ..Report::default() }));
    }
    #[test]
    fn report_does_not_accept_an_arbitrary_event_target_or_draft_text() {
        for value in [r#"{"active":true,"pending":false,"hasDraft":false,"saved":false,"event":"file-changed"}"#, r#"{"active":true,"pending":false,"hasDraft":false,"saved":false,"target":"main"}"#, r#"{"active":true,"pending":false,"hasDraft":false,"saved":false,"draft":"private text"}"#] {
            assert!(serde_json::from_str::<Report>(value).is_err());
        }
    }
}
