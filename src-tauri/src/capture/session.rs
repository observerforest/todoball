//! In-memory capture ownership. No app names, handles or drafts are persisted.

pub struct Session<T> {
    active: bool,
    target: Option<T>,
    generation: u32,
}

impl<T> Default for Session<T> {
    fn default() -> Self { Self { active: false, target: None, generation: 0 } }
}

impl<T> Session<T> {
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
        Ok(self.generation)
    }

    pub fn current_generation(&self) -> Option<u32> {
        self.active.then_some(self.generation)
    }

    /// Missing or superseded tokens cannot consume or activate another request's target.
    pub fn finish_if_current(&mut self, generation: Option<u32>) -> Option<T> {
        if generation.is_none() || generation != self.current_generation() { return None; }
        self.finish()
    }

    /// Consume the return target once, even if focus restoration is refused by the OS.
    fn finish(&mut self) -> Option<T> {
        self.active = false;
        self.target.take()
    }
}

#[cfg(test)]
mod tests {
    use super::Session;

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
        let mut session = Session { active: false, target: None, generation: u32::MAX };
        assert_eq!(session.begin(|| Some(17)), 1);
        assert_eq!(session.finish_if_current(Some(0)), None);
        assert_eq!(session.finish_if_current(Some(1)), Some(17));
    }
}
