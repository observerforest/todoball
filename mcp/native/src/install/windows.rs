//! Bounded Windows installer maintenance. No privilege escalation, name-wide
//! termination, service, retry loop, or access to TodoBall's data directory.
use super::policy::{self, Backend, Error, Outcome, Owner, Paths, Termination, TIME_LIMIT, EXECUTABLE};
use super::{diagnostics::fail, windows_paths::{Binding, Handle}};
use std::{ffi::OsString, mem::{size_of, zeroed}, ptr::null_mut, time::{Duration, Instant}};
use windows_sys::Win32::{
    Foundation::{GetLastError, ERROR_NO_MORE_FILES, ERROR_INVALID_PARAMETER, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT},
    Security::{CopySid, GetLengthSid, GetTokenInformation, TOKEN_QUERY, TOKEN_USER, TokenUser, TokenSessionId},
    System::{
        Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS},
        Threading::{GetCurrentProcess, GetCurrentProcessId, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE, PROCESS_SYNCHRONIZE},
    },
};

struct Process { handle: Handle, pid: u32 }
struct Windows { started: Instant, binding: Option<Binding>, report: Option<super::windows_notice::Writer> }
/// Start the shared clock before validating any argument or touching paths.
pub(super) fn run(arguments: &[OsString]) -> Result<Outcome, Error> {
    let started = Instant::now();
    if arguments.len() != 2 { return Err(fail(Error::Arguments, "arguments", "installation", "parse", None, "argument-count")); }
    let root = arguments[0].to_str().ok_or_else(|| fail(Error::Arguments, "arguments", "installation", "parse", None, "invalid-utf16"))?;
    let backup = arguments[1].to_str().ok_or_else(|| fail(Error::Arguments, "arguments", "backup", "parse", None, "invalid-utf16"))?;
    let paths = Paths::parse(root, backup).map_err(|e| fail(e, "arguments", "installation", "parse", None, "invalid-path"))?;
    let mut backend = Windows { started, binding: None, report: None };
    let result = policy::prepare(&mut backend, &paths).and_then(|outcome| {
        let parents = match &outcome { Outcome::Prepared(parents) => parents.clone(), Outcome::NotInstalled => Vec::new() };
        let report = super::report::Notice { version: env!("CARGO_PKG_VERSION").into(), install_id: paths.install_id(), terminated_count: parents.len() as u32, parent_names: parents };
        backend.report.take().ok_or(Error::Report)?.finish(&report)?;
        Ok(outcome)
    });
    if let Err(error) = &result { fail(*error, "prepare", "installation", "policy", None, error.code()); }
    result
}

fn api_failure(error: Error, stage: &'static str, operation: &'static str) -> Error {
    let code = unsafe { GetLastError() };
    fail(error, stage, "process", operation, Some(code), error.code())
}

fn process_owner(process: HANDLE) -> Result<Owner, Error> {
    let mut token = null_mut();
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 { return Err(api_failure(Error::ProcessUnavailable, "owner", "OpenProcessToken")); }
    let token = Handle(token);
    let mut bytes = 0;
    unsafe { GetTokenInformation(token.0, TokenUser, null_mut(), 0, &mut bytes); }
    if bytes < size_of::<TOKEN_USER>() as u32 || bytes > 64 * 1024 { return Err(Error::ProcessUnavailable); }
    let mut buffer = vec![0usize; (bytes as usize).div_ceil(size_of::<usize>())];
    if unsafe { GetTokenInformation(token.0, TokenUser, buffer.as_mut_ptr().cast(), bytes, &mut bytes) } == 0 { return Err(api_failure(Error::ProcessUnavailable, "owner", "GetTokenInformation")); }
    let user = unsafe { &*buffer.as_ptr().cast::<TOKEN_USER>() };
    let length = unsafe { GetLengthSid(user.User.Sid) };
    if length == 0 || length > 1024 { return Err(Error::ProcessUnavailable); }
    let mut sid = vec![0u8; length as usize];
    if unsafe { CopySid(length, sid.as_mut_ptr().cast(), user.User.Sid) } == 0 { return Err(api_failure(Error::ProcessUnavailable, "owner", "CopySid")); }
    let mut session = 0u32;
    if unsafe { GetTokenInformation(token.0, TokenSessionId, (&mut session as *mut u32).cast(), size_of::<u32>() as u32, &mut bytes) } == 0 { return Err(api_failure(Error::ProcessUnavailable, "owner", "GetTokenInformation")); }
    Ok(Owner { sid, session })
}

impl Backend for Windows {
    type Process = Process;
    fn elapsed(&self) -> Duration { self.started.elapsed() }
    fn validate_paths(&mut self, paths: &Paths) -> Result<Option<Paths>, Error> {
        self.binding = Binding::inspect(paths)?;
        // Reserve a writable report before policy can inspect or stop a target.
        self.report = Some(super::windows_notice::Writer::prepare(self.started)?);
        Ok(self.binding.as_ref().map(|binding| binding.paths.clone()))
    }
    fn current_owner(&mut self) -> Result<Owner, Error> { process_owner(unsafe { GetCurrentProcess() }) }
    fn snapshot(&mut self) -> Result<Vec<Process>, Error> {
        let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snapshot == INVALID_HANDLE_VALUE { return Err(api_failure(Error::Snapshot, "snapshot", "CreateToolhelp32Snapshot")); }
        let snapshot = Handle(snapshot);
        let mut entry: PROCESSENTRY32W = unsafe { zeroed() };
        entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
        let mut available = unsafe { Process32FirstW(snapshot.0, &mut entry) };
        let mut processes = Vec::new(); let mut inspected = 0usize;
        while available != 0 {
            inspected += 1;
            if self.elapsed() >= TIME_LIMIT { return Err(Error::Deadline); }
            if inspected > 65_536 { return Err(Error::Snapshot); }
            let length = entry.szExeFile.iter().position(|value| *value == 0).unwrap_or(entry.szExeFile.len());
            let name = String::from_utf16_lossy(&entry.szExeFile[..length]);
            if name.eq_ignore_ascii_case(EXECUTABLE) {
                if processes.len() >= 64 { return Err(Error::Snapshot); }
                let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, 0, entry.th32ProcessID) };
                if handle.is_null() {
                    // An already-exited PID is absent. Any other inability to
                    // inspect a named candidate blocks the installation.
                    let code = unsafe { GetLastError() };
                    if code != ERROR_INVALID_PARAMETER { return Err(fail(Error::ProcessUnavailable, "snapshot", "process", "OpenProcess", Some(code), "open-failed")); }
                } else { processes.push(Process { handle: Handle(handle), pid: entry.th32ProcessID }); }
            }
            available = unsafe { Process32NextW(snapshot.0, &mut entry) };
        }
        let code = unsafe { GetLastError() };
        if code != ERROR_NO_MORE_FILES { return Err(fail(Error::Snapshot, "snapshot", "process", "Process32NextW", Some(code), "snapshot-failed")); }
        Ok(processes)
    }
    fn image(&mut self, process: &Process) -> Result<String, Error> {
        let mut text = vec![0u16; 32_768]; let mut length = text.len() as u32;
        if unsafe { QueryFullProcessImageNameW(process.handle.0, 0, text.as_mut_ptr(), &mut length) } == 0 { return Err(api_failure(Error::ProcessUnavailable, "process-image", "QueryFullProcessImageNameW")); }
        let image = String::from_utf16(&text[..length as usize]).map_err(|_| Error::ProcessUnavailable)?;
        self.binding.as_ref().ok_or(Error::Identity)?.resolve_image(&image)
    }
    fn owner(&mut self, process: &Process) -> Result<Owner, Error> { process_owner(process.handle.0) }
    fn is_self(&self, process: &Process) -> bool { process.pid == unsafe { GetCurrentProcessId() } }
    fn exited(&mut self, process: &Process) -> Result<bool, Error> {
        match unsafe { WaitForSingleObject(process.handle.0, 0) } {
            WAIT_OBJECT_0 => Ok(true), WAIT_TIMEOUT => Ok(false), _ => Err(api_failure(Error::ProcessUnavailable, "exit-check", "WaitForSingleObject")),
        }
    }
    fn parent_names(&mut self, processes: &[Process]) -> Vec<Option<String>> {
        let targets: Vec<_> = processes.iter().map(|process| (process.pid, process.handle.0)).collect();
        super::windows_parents::names(&targets, self.started)
    }
    fn terminate(&mut self, process: &Process) -> Result<Termination, Error> {
        // Recheck the original/canonical directory bindings and target file ID
        // for EVERY process, after policy has rechecked this process handle.
        self.binding.as_ref().ok_or(Error::Identity)?.verify_target("terminate")?;
        if self.elapsed() >= TIME_LIMIT { return Err(Error::Deadline); }
        if unsafe { TerminateProcess(process.handle.0, 0) } != 0 { return Ok(Termination::Requested); }
        // The process may have exited itself after the final identity check.
        let code = unsafe { GetLastError() };
        if self.exited(process)? { Ok(Termination::AlreadyExited) } else { Err(fail(Error::Termination, "terminate", "process", "TerminateProcess", Some(code), "termination-failed")) }
    }
    fn wait(&mut self, process: &Process, remaining: Duration) -> Result<(), Error> {
        let milliseconds = remaining.as_millis().min(5_000) as u32;
        match unsafe { WaitForSingleObject(process.handle.0, milliseconds) } {
            WAIT_OBJECT_0 => Ok(()), WAIT_TIMEOUT => Err(Error::Deadline), _ => Err(api_failure(Error::Termination, "wait", "WaitForSingleObject")),
        }
    }
    fn park(&mut self, _: &Paths) -> Result<(), Error> {
        if self.elapsed() >= TIME_LIMIT { return Err(Error::Deadline); }
        self.binding.as_ref().ok_or(Error::Identity)?.park(self.started)
    }
    fn verify_parked(&mut self, _: &Paths) -> Result<(), Error> {
        self.binding.as_ref().ok_or(Error::Identity)?.verify_parked()
    }
}
