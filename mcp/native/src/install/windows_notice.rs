//! Installer-owned report creation and atomic publication. This module never
//! calls process enumeration, parent discovery, or the termination policy.
use super::{policy::{Error, Paths}, report::Notice, windows_notice_files::{Budget, Directory, File}};
use std::{ffi::OsString, path::Path, time::Instant};
const MARKER: &str = "reconnect-notice.json";
const HELPER: &str = "todoball-install-helper.exe";

pub(super) fn arguments(arguments: &[OsString]) -> Result<Paths, Error> {
    if arguments.len() != 2 { return Err(Error::Arguments); }
    Paths::parse(arguments[0].to_str().ok_or(Error::Arguments)?, arguments[1].to_str().ok_or(Error::Arguments)?)
}
fn helper_directory() -> Result<String, Error> {
    let executable = std::env::current_exe().map_err(|_| Error::Report)?;
    if executable.file_name().and_then(|name| name.to_str()).is_none_or(|name| !name.eq_ignore_ascii_case(HELPER)) { return Err(Error::Arguments); }
    executable.parent().and_then(Path::to_str).map(str::to_owned).ok_or(Error::Report)
}

pub(super) struct Writer { directory: Directory, file: File, budget: Budget }
impl Writer {
    pub fn prepare(started: Instant) -> Result<Self, Error> { Self::at(&helper_directory()?, Budget::new(started)) }
    fn at(root: &str, budget: Budget) -> Result<Self, Error> {
        let directory = Directory::bind(root, &budget)?;
        let file = directory.create(MARKER, &budget)?;
        Ok(Self { directory, file, budget })
    }
    pub fn finish(mut self, notice: &Notice) -> Result<(), Error> {
        if !notice.valid(env!("CARGO_PKG_VERSION"), None) { return Err(Error::Report); }
        let bytes = serde_json::to_vec(notice).map_err(|_| Error::Report)?;
        self.file.write(&bytes, &self.budget)?;
        self.directory.verify(&self.budget)?; self.budget.check()?;
        self.file.keep(); Ok(())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(super) enum Published { Verified, Warning }
#[derive(Default)]
struct Faults {
    #[cfg(test)] before_commit: bool,
    #[cfg(test)] after_commit: bool,
    #[cfg(test)] deadline_after_commit: bool,
}

pub(super) fn publish(arguments_: &[OsString]) -> Result<Published, Error> {
    let budget = Budget::new(Instant::now());
    let paths = arguments(arguments_)?;
    publish_at(&paths, &helper_directory()?, budget, Faults::default())
}

fn publish_at(paths: &Paths, helper: &str, budget: Budget, _faults: Faults) -> Result<Published, Error> {
    let source_directory = Directory::bind(helper, &budget)?;
    let source = source_directory.read(MARKER, &budget)?;
    let notice = Notice::decode(&source.read(&budget)?, env!("CARGO_PKG_VERSION"), Some(&paths.install_id())).ok_or(Error::Report)?;
    let bytes = serde_json::to_vec(&notice).map_err(|_| Error::Report)?;
    let destination = Directory::bind_installation(&format!(r"{}\mcp", paths.root), &budget)?;
    destination.check_existing(MARKER, &budget)?;
    let mut staging = destination.create(&format!("reconnect-notice.{}.tmp", notice.install_id), &budget)?;
    staging.write(&bytes, &budget)?;
    source_directory.verify(&budget)?; source.verify(&budget)?;
    destination.check_existing(MARKER, &budget)?;
    #[cfg(test)] if _faults.before_commit { return Err(Error::Report); }
    staging.replace(&destination, MARKER, &budget)?;
    // From here the complete new event is published, even if verification fails.
    #[cfg(test)] if _faults.deadline_after_commit { budget.expire(); }
    #[cfg(test)] if _faults.after_commit { return Ok(Published::Warning); }
    let verified = budget.check().and_then(|_| staging.verify(&budget)).and_then(|_| destination.verify(&budget));
    Ok(if verified.is_ok() { Published::Verified } else { Published::Warning })
}

#[cfg(test)]
#[path = "windows_notice_tests.rs"]
mod tests;
