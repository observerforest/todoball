//! Read the OS registration directly. A successful change must survive a fresh read.
use std::sync::Mutex;

#[cfg(target_os = "macos")]
mod launchctl;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(any(target_os = "windows", test))]
mod windows;

#[cfg(test)]
mod tests;
#[cfg(test)]
mod uninstall_tests;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Status {
    Enabled,
    Disabled,
    SystemDisabled,
    Move,
    Conflict,
    Unavailable,
}

impl Status {
    fn code(self) -> &'static str {
        match self {
            Self::Enabled => "enabled",
            Self::Disabled => "disabled",
            Self::SystemDisabled => "system_disabled",
            Self::Move => "move",
            Self::Conflict => "conflict",
            Self::Unavailable => "unavailable",
        }
    }
}

type Check<T> = Result<T, Status>;

struct Observed {
    registered: bool,
    blocked: bool,
}

impl Observed {
    fn status(&self) -> Status {
        if self.blocked { Status::SystemDisabled }
        else if self.registered { Status::Enabled }
        else { Status::Disabled }
    }
}

trait Registration {
    fn read(&self) -> Check<Observed>;
    fn change(&mut self, enabled: bool) -> Check<()>;
}

fn apply(store: &mut impl Registration, requested: Option<bool>) -> Check<Status> {
    let before = store.read()?;
    let Some(enabled) = requested else { return Ok(before.status()); };
    if before.registered == enabled || (enabled && before.blocked) {
        return Ok(before.status());
    }

    store.change(enabled)?;
    let after = store.read()?;
    if after.registered != enabled { return Err(Status::Unavailable); }
    Ok(after.status())
}

static ACCESS: Mutex<()> = Mutex::new(());

fn exclusive(operation: impl FnOnce() -> Check<Status>) -> Status {
    let Ok(_guard) = ACCESS.try_lock() else { return Status::Unavailable; };
    operation().unwrap_or_else(|status| status)
}

fn dispatch(requested: Option<bool>) -> Result<String, String> {
    let status = exclusive(|| {
        #[cfg(target_os = "macos")]
        return apply(&mut macos::LaunchAgent::current()?, requested);
        #[cfg(target_os = "windows")]
        return apply(&mut windows::Run::current()?, requested);
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = requested;
            Err(Status::Unavailable)
        }
    });
    Ok(status.code().to_owned())
}

pub(crate) fn launch_at_login_status() -> Result<String, String> {
    dispatch(None)
}

pub(crate) fn set_launch_at_login(enabled: bool) -> Result<String, String> {
    dispatch(Some(enabled))
}
