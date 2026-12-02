//! One operation owns the exit decision; stale replies cannot approve later attempts.
#[derive(Default, Debug, PartialEq)]
enum Phase {
    #[default]
    Idle,
    Saving { main: bool, capture: bool },
    Prompt,
    UpdatePrompt,
    Exiting,
}

#[derive(Default)]
pub(super) struct Session { phase: Phase, attempt: u32, system: bool }

impl Session {
    pub fn active(&self) -> bool { self.phase != Phase::Idle }
    pub fn exiting(&self) -> bool { self.phase == Phase::Exiting }

    pub fn request(&mut self, capture_open: bool) -> Option<u32> {
        if self.active() { return None; }
        Some(self.begin(capture_open))
    }

    pub fn begin_system(&mut self, capture_open: bool) -> Option<u32> {
        if self.exiting() || self.system { return None; }
        self.system = true;
        Some(self.begin(capture_open))
    }

    pub fn system(&self) -> bool { self.system }

    pub fn ordinary_attempt(&self) -> Option<u32> {
        (!self.system && matches!(self.phase, Phase::Saving { .. } | Phase::Prompt)).then_some(self.attempt)
    }

    pub fn release_system(&mut self) {
        if self.system {
            self.system = false;
            self.phase = Phase::Idle;
        }
    }

    fn begin(&mut self, capture_open: bool) -> u32 {
        self.attempt = self.attempt.wrapping_add(1).max(1);
        self.phase = Phase::Saving { main: false, capture: !capture_open };
        self.attempt
    }

    pub fn acknowledged(&mut self, attempt: u32, window: &str, saved: bool) -> bool {
        if !saved || self.attempt != attempt { return false; }
        let Phase::Saving { main, capture } = &mut self.phase else { return false; };
        match window { "main" => *main = true, "quick-capture" => *capture = true, _ => return false }
        if !(*main && *capture) { return false; }
        self.phase = Phase::Exiting;
        true
    }

    pub fn waiting_capture(&self) -> Option<(u32, bool)> {
        matches!(self.phase, Phase::Saving { capture: false, .. }).then_some((self.attempt, self.system))
    }

    pub fn timeout(&mut self, attempt: u32) -> bool {
        if self.system || self.attempt != attempt || !matches!(self.phase, Phase::Saving { .. }) { return false; }
        self.phase = Phase::Prompt;
        true
    }

    pub fn start_update_prompt(&mut self) -> bool {
        if self.active() { return false; }
        self.phase = Phase::UpdatePrompt;
        true
    }

    pub fn choose(&mut self, discard: bool) -> bool {
        if !matches!(self.phase, Phase::Prompt | Phase::UpdatePrompt) { return false; }
        self.phase = if discard { Phase::Exiting } else { Phase::Idle };
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn repeated_requests_wait_for_each_existing_window_and_exit_once() {
        let mut quit = Session::default();
        let attempt = quit.request(true).unwrap();
        assert!(quit.request(true).is_none());
        assert!(!quit.acknowledged(attempt, "unknown", true));
        assert!(!quit.acknowledged(attempt, "main", true));
        assert!(!quit.acknowledged(attempt, "main", true));
        assert!(quit.acknowledged(attempt, "quick-capture", true));
        assert!(!quit.acknowledged(attempt, "main", true));
        assert!(!quit.timeout(attempt));
    }

    #[test]
    fn failed_or_late_saves_never_override_the_prompt_or_a_retry() {
        let mut quit = Session::default();
        let first = quit.request(false).unwrap();
        assert!(!quit.acknowledged(first, "main", false));
        assert!(quit.timeout(first));
        assert!(!quit.acknowledged(first, "main", true));
        assert!(!quit.start_update_prompt());
        quit.choose(false);
        let next = quit.request(false).unwrap();
        assert!(!quit.timeout(first));
        assert!(!quit.acknowledged(first, "main", true));
        assert!(quit.acknowledged(next, "main", true));
    }

    #[test]
    fn system_logout_supersedes_a_prompt_and_rejects_its_late_choice() {
        let mut quit = Session::default();
        let old = quit.request(false).unwrap();
        assert!(quit.timeout(old));
        let system = quit.begin_system(false).unwrap();
        assert!(quit.system());
        assert!(quit.begin_system(false).is_none());
        assert!(!quit.choose(true));
        assert!(!quit.timeout(old));
        assert!(!quit.acknowledged(old, "main", true));
        assert!(quit.acknowledged(system, "main", true));
        quit.release_system(); // The OS can abandon logout; another quit still has to save.
        assert!(!quit.exiting());
        assert!(quit.request(false).is_some());
    }

    #[test]
    fn explicit_discard_authorizes_exit_from_either_prompt() {
        for update in [false, true] {
            let mut quit = Session::default();
            if update {
                assert!(quit.start_update_prompt());
                assert!(quit.request(false).is_none());
            } else {
                let id = quit.request(false).unwrap();
                assert!(quit.timeout(id));
            }
            assert!(!quit.exiting());
            quit.choose(true);
            assert!(quit.exiting());
        }
    }
}
