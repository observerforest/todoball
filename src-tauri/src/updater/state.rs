//! In-memory update transaction; the UI never supplies installable bytes.

pub(super) struct Session<U> {
    phase: Phase<U>,
}

enum Phase<U> {
    Idle,
    Checking,
    Available(U),
    Downloading,
    Downloaded(U, Vec<u8>),
    Installing,
    Installed,
}

impl<U> Default for Session<U> {
    fn default() -> Self {
        Self { phase: Phase::Idle }
    }
}

impl<U> Session<U> {
    pub(super) fn begin_check(&mut self) -> Result<(), String> {
        match self.phase {
            Phase::Checking | Phase::Downloading | Phase::Installing => Err("updater_busy".into()),
            Phase::Installed => Err("updater_restart_required".into()),
            _ => {
                self.phase = Phase::Checking;
                Ok(())
            }
        }
    }
    pub(super) fn checked(&mut self, result: Result<Option<U>, String>) -> Result<(), String> {
        if !matches!(self.phase, Phase::Checking) {
            return Err("updater_invalid_state".into());
        }
        self.phase = Phase::Idle;
        if let Some(update) = result? {
            self.phase = Phase::Available(update);
        }
        Ok(())
    }
    pub(super) fn begin_download(&mut self) -> Result<U, String> {
        let previous = std::mem::replace(&mut self.phase, Phase::Downloading);
        match previous {
            Phase::Available(update) => Ok(update),
            other => {
                self.phase = other;
                Err("updater_download_not_ready".into())
            }
        }
    }
    pub(super) fn downloaded(&mut self, update: U, result: Result<Vec<u8>, String>) -> Result<(), String> {
        if !matches!(self.phase, Phase::Downloading) {
            return Err("updater_invalid_state".into());
        }
        self.phase = Phase::Idle;
        let bytes = result?;
        self.phase = Phase::Downloaded(update, bytes);
        Ok(())
    }
    pub(super) fn begin_install(&mut self) -> Result<(U, Vec<u8>), String> {
        let previous = std::mem::replace(&mut self.phase, Phase::Installing);
        match previous {
            Phase::Downloaded(update, bytes) => Ok((update, bytes)),
            other => {
                self.phase = other;
                Err("updater_install_not_ready".into())
            }
        }
    }
    pub(super) fn installed(&mut self, result: Result<(), String>) -> Result<(), String> {
        if !matches!(self.phase, Phase::Installing) {
            return Err("updater_invalid_state".into());
        }
        self.phase = Phase::Idle;
        result?;
        self.phase = Phase::Installed;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::Session;

    fn candidate() -> Session<&'static str> {
        let mut session = Session::default();
        session.begin_check().unwrap();
        session.checked(Ok(Some("0.6.1"))).unwrap();
        session
    }

    #[test]
    fn check_cannot_implicitly_download_or_install() {
        let mut session = candidate();
        assert!(session.begin_install().is_err());
        assert_eq!(session.begin_download().unwrap(), "0.6.1");
        assert!(session.begin_install().is_err());
    }

    #[test]
    fn invalid_signature_discards_download_and_cannot_install() {
        let mut session = candidate();
        let update = session.begin_download().unwrap();
        assert!(session.downloaded(update, Err("invalid signature".into())).is_err());
        assert!(session.begin_install().is_err());
        assert!(session.begin_download().is_err());
        assert!(session.begin_check().is_ok());
    }

    #[test]
    fn verified_download_can_only_be_installed_once() {
        let mut session = candidate();
        let update = session.begin_download().unwrap();
        session.downloaded(update, Ok(vec![1, 2, 3])).unwrap();
        assert_eq!(session.begin_install().unwrap(), ("0.6.1", vec![1, 2, 3]));
        assert!(session.begin_install().is_err());
        session.installed(Ok(())).unwrap();
        assert!(session.begin_install().is_err());
        assert!(session.begin_check().is_err());
        assert!(session.begin_download().is_err());
    }

    #[test]
    fn active_operations_reject_competing_requests() {
        let mut session = Session::<&str>::default();
        session.begin_check().unwrap();
        assert!(session.begin_check().is_err());
        assert!(session.begin_download().is_err());
        assert!(session.begin_install().is_err());
        session.checked(Ok(Some("0.6.1"))).unwrap();
        let update = session.begin_download().unwrap();
        assert!(session.begin_check().is_err());
        assert!(session.begin_download().is_err());
        session.downloaded(update, Ok(vec![1])).unwrap();
        session.begin_install().unwrap();
        assert!(session.begin_check().is_err());
        assert!(session.begin_download().is_err());
    }

    #[test]
    fn failed_check_and_install_clear_the_previous_candidate() {
        let mut session = candidate();
        session.begin_check().unwrap();
        assert!(session.checked(Err("offline".into())).is_err());
        assert!(session.begin_download().is_err());
        session.begin_check().unwrap();
        session.checked(Ok(None)).unwrap();
        assert!(session.begin_download().is_err());
        session.begin_check().unwrap();
        session.checked(Ok(Some("0.6.1"))).unwrap();
        let update = session.begin_download().unwrap();
        session.downloaded(update, Ok(vec![1])).unwrap();
        session.begin_install().unwrap();
        assert!(session.installed(Err("install failed".into())).is_err());
        assert!(session.begin_install().is_err());
        assert!(session.begin_download().is_err());
    }
}
