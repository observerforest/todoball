//! In-memory capture ownership. No app names, handles or drafts are persisted.

pub struct Session<T> {
    active: bool,
    writes: usize,
    target: Option<T>,
    generation: u32,
    approved: bool,
    acknowledged: bool,
    writable: bool,
    offered: bool,
    installing: bool,
    has_draft: bool,
    has_submitted: bool,
}

impl<T> Default for Session<T> {
    fn default() -> Self { Self { writes: 0, active: false, target: None, generation: 0, approved: false, acknowledged: false, writable: false, offered: false, installing: false, has_draft: false, has_submitted: false } }
}

impl<T> Session<T> {
    pub fn request(&mut self, acquire: impl FnOnce() -> Result<Option<T>, String>) -> Result<u32, String> {
        if self.installing { return Err("capture_update_locked".into()); }
        self.try_begin(acquire)
    }
    pub fn approve(&mut self, generation: Option<u32>) -> bool {
        if generation.is_none() || generation != self.current_generation() || self.approved || self.installing { return false; }
        self.approved = true;
        true
    }
    pub fn ready_generation(&self) -> Option<u32> { (self.approved && !self.installing).then(|| self.current_generation()).flatten() }
    pub fn acknowledged_generation(&self) -> Option<u32> {
        if self.acknowledged { self.ready_generation() } else { None }
    }
    // Once shown, the same page stays writable during a repeated-hotkey handshake.
    // Request generations still guard reports and closes; only a finished session
    // releases this capability.
    pub fn can_write(&self) -> bool { self.active && self.writable && !self.installing }
    pub fn may_expire_offer(&self, generation: u32) -> bool {
        self.ready_generation() == Some(generation) && !self.acknowledged && !self.can_write()
    }
    pub fn acknowledge(&mut self, generation: Option<u32>) -> bool {
        if generation.is_none() || generation != self.ready_generation() || self.acknowledged { return false; }
        self.acknowledged = true;
        self.writable = true;
        true
    }
    pub fn offer(&mut self, generation: u32) -> bool {
        if self.ready_generation() != Some(generation) || self.offered { return false; }
        self.offered = true;
        true
    }
    pub fn remember_draft(&mut self, has_draft: bool) { self.has_draft = has_draft; }
    pub fn remember_submission(&mut self, submitted: bool) {
        // An unapproved webview cannot manufacture a previous authorized submission.
        self.has_submitted = submitted && self.has_draft && (self.can_write() || self.has_submitted);
    }

    pub fn needs_quit_reopen(&self) -> bool {
        self.has_submitted && !self.can_write() && !self.installing
    }

    pub fn begin_write(&mut self) -> Result<(), String> {
        if !self.can_write() { return Err("capture_not_active".into()); }
        self.writes += 1;
        Ok(())
    }

    pub fn finish_write(&mut self) { self.writes -= 1; }

    pub fn reserve_install(&mut self) -> Result<(), String> {
        if self.writes != 0 || self.active || self.has_draft || self.installing { return Err("capture_update_blocked".into()); }
        self.installing = true;
        Ok(())
    }
    pub fn release_install(&mut self) { self.installing = false; }
    /// Each activation supersedes pending closes while retaining the original return target.
    #[cfg(test)]
    pub fn begin(&mut self, acquire: impl FnOnce() -> Option<T>) -> u32 {
        self.try_begin::<std::convert::Infallible>(|| Ok(acquire())).unwrap()
    }

    pub fn try_begin<E>(&mut self, acquire: impl FnOnce() -> Result<Option<T>, E>) -> Result<u32, E> {
        if !self.active {
            self.target = acquire()?;
            self.active = true;
        }
        self.generation = self.generation.wrapping_add(1).max(1);
        self.approved = false;
        self.acknowledged = false;
        self.offered = false;
        Ok(self.generation)
    }

    pub fn current_generation(&self) -> Option<u32> {
        self.active.then_some(self.generation)
    }

    pub fn target_mut(&mut self, generation: Option<u32>) -> Option<&mut T> {
        if generation.is_none() || generation != self.current_generation() { return None; }
        self.target.as_mut()
    }

    /// Missing or superseded tokens cannot consume or activate another request's target.
    pub fn finish_if_current(&mut self, generation: Option<u32>) -> Option<T> {
        if generation.is_none() || generation != self.current_generation() { return None; }
        self.finish()
    }

    /// Consume the return target once, even if focus restoration is refused by the OS.
    fn finish(&mut self) -> Option<T> {
        self.active = false;
        self.writable = false;
        self.target.take()
    }
}

#[cfg(test)]
mod tests {
    use super::Session;

    #[test]
    fn only_an_already_submitted_hidden_capture_reopens_and_still_needs_approval_to_write() {
        let mut session = Session::default();
        let first = session.request(|| Ok(Some(1))).unwrap();
        session.remember_draft(true);
        session.remember_submission(true);
        assert!(!session.needs_quit_reopen(), "never accepted a submission from this page");
        session.approve(Some(first));
        session.acknowledge(Some(first));
        session.remember_submission(false);
        session.finish_if_current(Some(first));
        assert!(!session.needs_quit_reopen(), "unsent text stays a draft");
        let second = session.request(|| Ok(Some(1))).unwrap();
        session.approve(Some(second)); session.acknowledge(Some(second));
        session.remember_submission(true);
        session.finish_if_current(Some(second));
        assert!(session.needs_quit_reopen());
        assert!(session.begin_write().is_err());
        let retry = session.request(|| Ok(Some(1))).unwrap();
        assert!(session.begin_write().is_err());
        session.approve(Some(retry));
        assert!(session.begin_write().is_err());
        session.acknowledge(Some(retry));
        session.begin_write().unwrap();
        session.finish_write();
        session.remember_draft(false); session.remember_submission(false);
        session.finish_if_current(Some(retry));
        assert!(!session.needs_quit_reopen());
    }

    #[test]
    fn closing_a_capture_during_its_disk_write_preserves_the_installer_barrier() {
        let mut session = Session::default();
        let generation = session.request(|| Ok(Some(1))).unwrap();
        assert!(session.approve(Some(generation)));
        assert!(session.acknowledge(Some(generation)));
        session.begin_write().unwrap();
        session.finish_if_current(Some(generation));
        assert!(session.reserve_install().is_err());
        assert!(session.begin_write().is_err());
        session.finish_write();
        session.reserve_install().unwrap();
    }

    #[test]
    fn a_visible_session_keeps_write_permission_while_a_repeated_request_waits_for_ack() {
        let mut session = Session::<u32>::default();
        let first = session.request(|| Ok(Some(17))).unwrap();
        assert!(!session.can_write());
        session.approve(Some(first));
        assert!(!session.can_write());
        assert!(session.may_expire_offer(first));
        session.acknowledge(Some(first));
        assert!(session.can_write());
        let next = session.request(|| panic!("keep original return target")).unwrap();
        assert_eq!(session.acknowledged_generation(), None);
        assert!(session.can_write(), "visible old page can complete CAS before the new offer arrives");
        assert!(session.finish_if_current(Some(first)).is_none());
        session.approve(Some(next));
        assert!(session.can_write());
        assert!(!session.may_expire_offer(next), "an ACK timeout must not discard an already visible draft");
        session.acknowledge(Some(next));
        session.finish_if_current(Some(next));
        assert!(!session.can_write());
        session.request(|| Ok(Some(28))).unwrap();
        assert!(!session.can_write(), "a new hidden session must earn its own first ACK");
    }

    #[test]
    fn a_lost_start_notification_cannot_claim_started_until_the_page_acknowledges() {
        let mut session = Session::<u32>::default();
        let generation = session.begin(|| Some(17));
        session.approve(Some(generation));
        assert_eq!(session.ready_generation(), Some(generation));
        assert_eq!(session.acknowledged_generation(), None);
        assert!(!session.acknowledge(Some(generation + 1)));
        assert!(session.acknowledge(Some(generation)));
        assert_eq!(session.acknowledged_generation(), Some(generation));
        assert!(!session.acknowledge(Some(generation)), "duplicate acknowledgement must not present twice");
        let next = session.begin(|| panic!("keep return target"));
        session.approve(Some(next));
        assert_eq!(session.acknowledged_generation(), None);
        assert!(!session.acknowledge(Some(generation)), "late acknowledgement cannot start a newer session");
        assert!(session.acknowledge(Some(next)));
        session.finish_if_current(Some(next));
        assert_eq!(session.acknowledged_generation(), None);
    }

    #[test]
    fn delayed_main_approval_and_input_reports_cannot_leave_an_install_gap() {
        let mut session = Session::<u32>::default();
        let generation = session.request(|| Ok(Some(17))).unwrap();
        assert_eq!(session.ready_generation(), None, "input is not writable before the main window approves it");
        assert!(session.reserve_install().is_err(), "a native request blocks exit even before its UI event or first report arrives");
        assert!(!session.approve(Some(generation + 1)));
        assert!(session.approve(Some(generation)));
        assert_eq!(session.ready_generation(), Some(generation));
        session.finish_if_current(Some(generation));
        session.reserve_install().unwrap();
        assert!(session.request(|| panic!("install reservation must reject before acquiring focus")).is_err());
        assert_eq!(session.ready_generation(), None);
        session.release_install();
        assert!(session.request(|| Ok(Some(28))).is_ok());
    }

    #[test]
    fn hidden_drafts_block_install_and_repeated_approval_does_not_reopen_a_session() {
        let mut session = Session::<u32>::default();
        let generation = session.request(|| Ok(Some(17))).unwrap();
        session.approve(Some(generation));
        assert!(!session.approve(Some(generation)), "late duplicate approval cannot repeat presentation");
        session.remember_draft(true);
        session.finish_if_current(Some(generation));
        assert!(session.reserve_install().is_err(), "a dismissed input still owns its unsaved draft");
        let generation = session.request(|| Ok(Some(28))).unwrap();
        session.approve(Some(generation));
        session.remember_draft(false);
        session.finish_if_current(Some(generation));
        assert!(session.reserve_install().is_ok());
        assert!(session.reserve_install().is_err());
    }

    #[test]
    fn failed_presentation_does_not_claim_a_session_or_block_the_next_request() {
        let mut session = Session::<u32>::default();
        assert_eq!(session.try_begin(|| Err("presentation failed")), Err("presentation failed"));
        assert_eq!(session.current_generation(), None);
        let generation = session.begin(|| Some(42));
        assert_eq!(session.finish_if_current(Some(generation)), Some(42));
    }

    #[test]
    fn repeated_capture_preserves_the_first_target_until_finished() {
        let mut session = Session::default();
        session.begin(|| Some(17));
        session.begin(|| panic!("must not recapture TodoBall as the return target"));
        assert_eq!(session.finish(), Some(17));
        assert_eq!(session.finish(), None);
        session.begin(|| Some(28));
        assert_eq!(session.finish(), Some(28));
    }

    #[test]
    fn no_external_target_is_still_an_active_capture() {
        let mut session = Session::<u32>::default();
        session.begin(|| None);
        session.begin(|| panic!("an internal capture must not acquire an unrelated later app"));
        assert_eq!(session.finish(), None);
        session.begin(|| Some(42));
        assert_eq!(session.finish(), Some(42));
    }

    #[test]
    fn an_old_pending_finish_cannot_consume_a_new_capture_request() {
        let mut session = Session::default();
        let old = session.begin(|| Some(17));
        let current = session.begin(|| panic!("the original target stays attached to this capture"));
        assert_ne!(old, current);
        assert_eq!(session.finish_if_current(Some(old)), None);
        assert_eq!(session.current_generation(), Some(current));
        assert_eq!(session.finish_if_current(Some(current)), Some(17));
        assert_eq!(session.finish_if_current(Some(current)), None);
    }

    #[test]
    fn untagged_finish_and_a_prior_sessions_cleanup_are_noops() {
        let mut session = Session::default();
        let old = session.begin(|| Some(17));
        assert_eq!(session.finish_if_current(None), None);
        assert_eq!(session.finish_if_current(Some(old)), Some(17));
        let current = session.begin(|| Some(28));
        assert_eq!(session.finish_if_current(Some(old)), None);
        assert_eq!(session.finish_if_current(Some(current)), Some(28));
    }

    #[test]
    fn request_generation_wraps_without_using_the_uninitialized_zero_value() {
        let mut session = Session { generation: u32::MAX, ..Session::default() };
        assert_eq!(session.begin(|| Some(17)), 1);
        assert_eq!(session.finish_if_current(Some(0)), None);
        assert_eq!(session.finish_if_current(Some(1)), Some(17));
    }
}
