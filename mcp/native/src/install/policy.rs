use std::time::Duration;

pub(super) const TIME_LIMIT: Duration = Duration::from_secs(5);
pub(super) const EXECUTABLE: &str = "todoball-mcp.exe";
pub(super) const BACKUP_PREFIX: &str = ".todoball-mcp-install-";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Error { Arguments, Path, PathUnsafe, BackupExists, Snapshot, ProcessUnavailable, Identity, Termination, Deadline, Rename, Verification, Report }
impl Error {
    pub(super) fn code(self) -> &'static str { match self {
        Self::Arguments => "invalid-arguments", Self::Path => "invalid-path", Self::PathUnsafe => "unsafe-path",
        Self::BackupExists => "backup-exists", Self::Snapshot => "snapshot-failed", Self::ProcessUnavailable => "process-unavailable",
        Self::Identity => "identity-mismatch", Self::Termination => "termination-failed", Self::Deadline => "deadline-exceeded",
        Self::Rename => "rename-failed", Self::Verification => "verification-failed", Self::Report => "report-failed",
    } }
}
#[derive(Debug, PartialEq, Eq)]
pub(super) enum Outcome { Prepared(Vec<Option<String>>), NotInstalled }
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum Termination { Requested, AlreadyExited }
#[derive(Clone, Debug)]
pub(super) struct Paths { pub root: String, pub target: String, pub backup: String }
impl Paths {
    pub fn install_id(&self) -> String {
        self.backup.rsplit_once('\\').unwrap().1.strip_prefix(BACKUP_PREFIX).unwrap().strip_suffix(".bak").unwrap().to_ascii_lowercase()
    }
    pub fn parse(root: &str, backup: &str) -> Result<Self, Error> {
        fn absolute(value: &str) -> bool {
            let bytes = value.as_bytes();
            if bytes.len() < 4 || !bytes[0].is_ascii_alphabetic() || &bytes[1..3] != b":\\" || value.encode_utf16().count() > 32_000 { return false; }
            value[3..].split('\\').all(|part| {
                let stem = part.split('.').next().unwrap_or("").to_ascii_uppercase();
                !part.is_empty() && !part.ends_with(['.', ' '])
                    && !part.chars().any(|c| c.is_control() || "/:<>\"|?*".contains(c))
                    && !["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"].contains(&stem.as_str())
            })
        }
        if !absolute(root) || !absolute(backup) { return Err(Error::Path); }
        let parent = format!(r"{root}\mcp\bin\win-x64");
        let (backup_parent, name) = backup.rsplit_once('\\').ok_or(Error::Path)?;
        let nonce = name.strip_prefix(BACKUP_PREFIX).and_then(|name| name.strip_suffix(".bak")).ok_or(Error::Path)?;
        if backup_parent != parent || nonce.len() != 32 || !nonce.bytes().all(|b| b.is_ascii_hexdigit()) { return Err(Error::Path); }
        Ok(Self { root: root.into(), target: format!(r"{parent}\{EXECUTABLE}"), backup: backup.into() })
    }
}
#[derive(Clone, PartialEq, Eq)]
pub(super) struct Owner { pub sid: Vec<u8>, pub session: u32 }

pub(super) trait Backend {
    type Process;
    fn elapsed(&self) -> Duration;
    fn validate_paths(&mut self, paths: &Paths) -> Result<Option<Paths>, Error>;
    fn current_owner(&mut self) -> Result<Owner, Error>;
    fn snapshot(&mut self) -> Result<Vec<Self::Process>, Error>;
    fn image(&mut self, process: &Self::Process) -> Result<String, Error>;
    fn owner(&mut self, process: &Self::Process) -> Result<Owner, Error>;
    fn is_self(&self, process: &Self::Process) -> bool;
    fn exited(&mut self, process: &Self::Process) -> Result<bool, Error>;
    fn parent_names(&mut self, processes: &[Self::Process]) -> Vec<Option<String>>;
    fn terminate(&mut self, process: &Self::Process) -> Result<Termination, Error>;
    fn wait(&mut self, process: &Self::Process, remaining: Duration) -> Result<(), Error>;
    fn park(&mut self, paths: &Paths) -> Result<(), Error>;
    fn verify_parked(&mut self, paths: &Paths) -> Result<(), Error>;
}

fn remaining<B: Backend>(backend: &B) -> Result<Duration, Error> {
    TIME_LIMIT.checked_sub(backend.elapsed()).filter(|time| !time.is_zero()).ok_or(Error::Deadline)
}

pub(super) fn same_path(left: &str, right: &str) -> bool {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Globalization::CompareStringOrdinal;
        let left: Vec<_> = left.encode_utf16().collect(); let right: Vec<_> = right.encode_utf16().collect();
        unsafe { CompareStringOrdinal(left.as_ptr(), left.len() as i32, right.as_ptr(), right.len() as i32, 1) == 2 }
    }
    #[cfg(not(windows))]
    { left.to_lowercase() == right.to_lowercase() }
}

/// One bounded maintenance transaction. All candidate identities are inspected
/// before the first termination; handles, not reusable PIDs, survive each check.
pub(super) fn prepare<B: Backend>(backend: &mut B, paths: &Paths) -> Result<Outcome, Error> {
    remaining(backend)?;
    let resolved = backend.validate_paths(paths)?;
    remaining(backend)?;
    let Some(paths) = resolved else { return Ok(Outcome::NotInstalled); };
    let current = backend.current_owner()?;
    remaining(backend)?;
    let processes = backend.snapshot()?;
    let mut targets = Vec::new();
    for process in processes {
        remaining(backend)?;
        if backend.exited(&process)? { continue; }
        if !same_path(&backend.image(&process)?, &paths.target) { continue; }
        if backend.is_self(&process) || backend.owner(&process)? != current { return Err(Error::Identity); }
        targets.push(process);
    }
    remaining(backend)?;
    let parents = backend.parent_names(&targets);
    remaining(backend)?;
    let mut terminated = Vec::new();
    for (index, process) in targets.into_iter().enumerate() {
        remaining(backend)?;
        if backend.exited(&process)? { continue; }
        if !same_path(&backend.image(&process)?, &paths.target) || backend.owner(&process)? != current { return Err(Error::Identity); }
        remaining(backend)?;
        let result = backend.terminate(&process)?;
        let wait = remaining(backend)?;
        backend.wait(&process, wait)?;
        if result == Termination::Requested { terminated.push(parents.get(index).cloned().flatten()); }
    }
    remaining(backend)?;
    backend.park(&paths)?;
    remaining(backend)?;
    backend.verify_parked(&paths)?;
    remaining(backend)?;
    Ok(Outcome::Prepared(terminated))
}

#[cfg(test)]
#[path = "tests.rs"]
mod tests;
