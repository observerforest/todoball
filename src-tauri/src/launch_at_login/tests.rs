use super::*;

#[derive(Default)]
struct Fake {
    registered: bool,
    blocked: bool,
    error: Option<Status>,
    writes: usize,
    ignore_write: bool,
}

impl Registration for Fake {
    fn read(&self) -> Check<Observed> {
        if let Some(error) = self.error { return Err(error); }
        Ok(Observed { registered: self.registered, blocked: self.blocked })
    }

    fn change(&mut self, enabled: bool) -> Check<()> {
        self.writes += 1;
        if !self.ignore_write { self.registered = enabled; }
        Ok(())
    }
}

#[test]
fn no_registration_without_consent_and_no_repair_after_external_removal() {
    let mut fake = Fake::default();
    assert_eq!(apply(&mut fake, None), Ok(Status::Disabled));
    assert_eq!(apply(&mut fake, Some(false)), Ok(Status::Disabled));
    assert_eq!(fake.writes, 0);
    assert_eq!(apply(&mut fake, Some(true)), Ok(Status::Enabled));
    assert_eq!(apply(&mut fake, Some(true)), Ok(Status::Enabled));
    fake.registered = false;
    assert_eq!(apply(&mut fake, None), Ok(Status::Disabled));
    assert_eq!(fake.writes, 1);
}

#[test]
fn failed_readback_is_never_success_and_does_not_retry() {
    for enabled in [true, false] {
        let mut fake = Fake { ignore_write: true, registered: !enabled, ..Fake::default() };
        assert_eq!(apply(&mut fake, Some(enabled)), Err(Status::Unavailable));
        assert_eq!(fake.writes, 1);
    }
}

#[test]
fn unknown_and_external_overrides_are_preserved() {
    for error in [Status::Conflict, Status::Move, Status::Unavailable] {
        let mut fake = Fake { error: Some(error), ..Fake::default() };
        for action in [None, Some(true), Some(false)] {
            assert_eq!(apply(&mut fake, action), Err(error));
        }
        assert_eq!(fake.writes, 0);
    }

    let mut fake = Fake { blocked: true, registered: true, ..Fake::default() };
    assert_eq!(apply(&mut fake, None), Ok(Status::SystemDisabled));
    assert_eq!(apply(&mut fake, Some(true)), Ok(Status::SystemDisabled));
    assert_eq!(fake.writes, 0);
    assert_eq!(apply(&mut fake, Some(false)), Ok(Status::SystemDisabled));
    assert!(!fake.registered && fake.blocked);
    assert_eq!(apply(&mut fake, Some(true)), Ok(Status::SystemDisabled));
    assert_eq!(fake.writes, 1);
}

#[test]
fn concurrent_actions_do_not_queue_a_second_write() {
    let _guard = ACCESS.lock().unwrap();
    let mut fake = Fake::default();
    assert_eq!(exclusive(|| apply(&mut fake, Some(true))), Status::Unavailable);
    assert_eq!(fake.writes, 0);
}
