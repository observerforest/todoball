//! Bounded Windows installer maintenance. No privilege escalation, name-wide
//! termination, service, retry loop, or access to TodoBall's data directory.
use super::policy::{self, Backend, Error, Outcome, Owner, Paths, TIME_LIMIT, EXECUTABLE};
use std::{ffi::{c_void, OsString}, mem::{size_of, zeroed}, ptr::{null, null_mut}, time::{Duration, Instant}};
use windows_sys::Win32::{
    Foundation::{CloseHandle, GetLastError, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, ERROR_NO_MORE_FILES, ERROR_INVALID_PARAMETER, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT},
    Security::{CopySid, GetLengthSid, GetTokenInformation, TOKEN_QUERY, TOKEN_USER, TokenUser, TokenSessionId},
    Storage::FileSystem::{CreateFileW, GetFileInformationByHandle, GetFinalPathNameByHandleW, GetFileType, FILE_TYPE_DISK, SetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_WRITE_DATA, DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_SHARE_DELETE, OPEN_EXISTING, FILE_RENAME_INFO, FileRenameInfo},
    System::{
        Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS},
        Threading::{GetCurrentProcess, GetCurrentProcessId, OpenProcess, OpenProcessToken, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_TERMINATE, PROCESS_SYNCHRONIZE},
    },
};

struct Handle(HANDLE);
impl Drop for Handle { fn drop(&mut self) { unsafe { CloseHandle(self.0); } } }
struct Process { handle: Handle, pid: u32 }
struct Windows { started: Instant, directories: Vec<Handle> }
fn wide(value: &str) -> Vec<u16> { value.encode_utf16().chain(Some(0)).collect() }
fn absent(error: u32) -> bool { error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND }

/// Start the shared clock before validating any argument or touching paths.
pub(super) fn run(arguments: &[OsString]) -> Result<Outcome, Error> {
    let started = Instant::now();
    if arguments.len() != 2 { return Err(Error::Arguments); }
    let root = arguments[0].to_str().ok_or(Error::Arguments)?;
    let backup = arguments[1].to_str().ok_or(Error::Arguments)?;
    let paths = Paths::parse(root, backup)?;
    policy::prepare(&mut Windows { started, directories: Vec::new() }, &paths)
}

fn info(handle: HANDLE) -> Result<BY_HANDLE_FILE_INFORMATION, Error> {
    let mut result = unsafe { zeroed() };
    if unsafe { GetFileInformationByHandle(handle, &mut result) } == 0 { return Err(Error::PathUnsafe); }
    if result.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 { return Err(Error::PathUnsafe); }
    Ok(result)
}

fn open_checked(path: &str, directory: bool, exclusive: bool) -> Result<Option<Handle>, Error> {
    let desired = if exclusive { FILE_WRITE_DATA | DELETE } else { FILE_READ_ATTRIBUTES };
    // Directory handles intentionally omit DELETE sharing to hold the inspected
    // path chain still. The final executable may be renamed only in park().
    let sharing = if exclusive { 0 } else { FILE_SHARE_READ | FILE_SHARE_WRITE | if directory { 0 } else { FILE_SHARE_DELETE } };
    let handle = unsafe { CreateFileW(wide(path).as_ptr(), desired, sharing, null(), OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, null_mut()) };
    if handle == INVALID_HANDLE_VALUE {
        let error = unsafe { GetLastError() };
        return if absent(error) { Ok(None) } else { Err(Error::PathUnsafe) };
    }
    let handle = Handle(handle);
    if unsafe { GetFileType(handle.0) } != FILE_TYPE_DISK { return Err(Error::PathUnsafe); }
    let attributes = info(handle.0)?.dwFileAttributes;
    if (attributes & FILE_ATTRIBUTE_DIRECTORY != 0) != directory { return Err(Error::PathUnsafe); }
    Ok(Some(handle))
}

fn process_owner(process: HANDLE) -> Result<Owner, Error> {
    let mut token = null_mut();
    if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 { return Err(Error::ProcessUnavailable); }
    let token = Handle(token);
    let mut bytes = 0;
    unsafe { GetTokenInformation(token.0, TokenUser, null_mut(), 0, &mut bytes); }
    if bytes < size_of::<TOKEN_USER>() as u32 || bytes > 64 * 1024 { return Err(Error::ProcessUnavailable); }
    let mut buffer = vec![0usize; (bytes as usize).div_ceil(size_of::<usize>())];
    if unsafe { GetTokenInformation(token.0, TokenUser, buffer.as_mut_ptr().cast(), bytes, &mut bytes) } == 0 { return Err(Error::ProcessUnavailable); }
    let user = unsafe { &*buffer.as_ptr().cast::<TOKEN_USER>() };
    let length = unsafe { GetLengthSid(user.User.Sid) };
    if length == 0 || length > 1024 { return Err(Error::ProcessUnavailable); }
    let mut sid = vec![0u8; length as usize];
    if unsafe { CopySid(length, sid.as_mut_ptr().cast(), user.User.Sid) } == 0 { return Err(Error::ProcessUnavailable); }
    let mut session = 0u32;
    if unsafe { GetTokenInformation(token.0, TokenSessionId, (&mut session as *mut u32).cast(), size_of::<u32>() as u32, &mut bytes) } == 0 { return Err(Error::ProcessUnavailable); }
    Ok(Owner { sid, session })
}

impl Backend for Windows {
    type Process = Process;
    fn elapsed(&self) -> Duration { self.started.elapsed() }
    fn validate_paths(&mut self, paths: &Paths) -> Result<bool, Error> {
        // Drive-root and all existing ancestors must be ordinary directories.
        // Fresh installs can have missing suffixes; no directories are created.
        let parent = paths.target.rsplit_once('\\').ok_or(Error::Path)?.0;
        let mut current = parent[..3].to_owned();
        let mut chain = vec![current.clone()];
        for component in parent[3..].split('\\') {
            if !current.ends_with('\\') { current.push('\\'); }
            current.push_str(component); chain.push(current.clone());
        }
        let mut missing = false;
        for path in chain {
            if self.elapsed() >= TIME_LIMIT { return Err(Error::Deadline); }
            if missing { break; }
            match open_checked(&path, true, false)? {
                Some(handle) => self.directories.push(handle),
                None => missing = true,
            }
        }
        if open_checked(&paths.backup, false, false)?.is_some() { return Err(Error::BackupExists); }
        let target = open_checked(&paths.target, false, false)?;
        if missing && target.is_some() { return Err(Error::PathUnsafe); }
        Ok(target.is_some())
    }
    fn current_owner(&mut self) -> Result<Owner, Error> { process_owner(unsafe { GetCurrentProcess() }) }
    fn snapshot(&mut self) -> Result<Vec<Process>, Error> {
        let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
        if snapshot == INVALID_HANDLE_VALUE { return Err(Error::Snapshot); }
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
                    if unsafe { GetLastError() } != ERROR_INVALID_PARAMETER { return Err(Error::ProcessUnavailable); }
                } else { processes.push(Process { handle: Handle(handle), pid: entry.th32ProcessID }); }
            }
            available = unsafe { Process32NextW(snapshot.0, &mut entry) };
        }
        if unsafe { GetLastError() } != ERROR_NO_MORE_FILES { return Err(Error::Snapshot); }
        Ok(processes)
    }
    fn image(&mut self, process: &Process) -> Result<String, Error> {
        let mut text = vec![0u16; 32_768]; let mut length = text.len() as u32;
        if unsafe { QueryFullProcessImageNameW(process.handle.0, 0, text.as_mut_ptr(), &mut length) } == 0 { return Err(Error::ProcessUnavailable); }
        String::from_utf16(&text[..length as usize]).map_err(|_| Error::ProcessUnavailable)
    }
    fn owner(&mut self, process: &Process) -> Result<Owner, Error> { process_owner(process.handle.0) }
    fn is_self(&self, process: &Process) -> bool { process.pid == unsafe { GetCurrentProcessId() } }
    fn exited(&mut self, process: &Process) -> Result<bool, Error> {
        match unsafe { WaitForSingleObject(process.handle.0, 0) } {
            WAIT_OBJECT_0 => Ok(true), WAIT_TIMEOUT => Ok(false), _ => Err(Error::ProcessUnavailable),
        }
    }
    fn terminate(&mut self, process: &Process) -> Result<(), Error> {
        if self.elapsed() >= TIME_LIMIT { return Err(Error::Deadline); }
        if unsafe { TerminateProcess(process.handle.0, 0) } != 0 { return Ok(()); }
        // The process may have exited itself after the final identity check.
        if self.exited(process)? { Ok(()) } else { Err(Error::Termination) }
    }
    fn wait(&mut self, process: &Process, remaining: Duration) -> Result<(), Error> {
        let milliseconds = remaining.as_millis().min(5_000) as u32;
        match unsafe { WaitForSingleObject(process.handle.0, milliseconds) } {
            WAIT_OBJECT_0 => Ok(()), WAIT_TIMEOUT => Err(Error::Deadline), _ => Err(Error::Termination),
        }
    }
    fn park(&mut self, paths: &Paths) -> Result<(), Error> {
        if self.elapsed() >= TIME_LIMIT { return Err(Error::Deadline); }
        if open_checked(&paths.backup, false, false)?.is_some() { return Err(Error::BackupExists); }
        // Exclusive write/delete access fails for a newly restarted executable
        // mapping. While held, no agent can reopen the old executable path.
        // No content is written: the handle is used only for the atomic rename.
        let executable = open_checked(&paths.target, false, true).map_err(|_| Error::Rename)?.ok_or(Error::Rename)?;
        let mut resolved = vec![0u16; 32_768];
        let length = unsafe { GetFinalPathNameByHandleW(executable.0, resolved.as_mut_ptr(), resolved.len() as u32, 0) };
        if length == 0 || length as usize >= resolved.len() { return Err(Error::PathUnsafe); }
        let resolved = String::from_utf16(&resolved[..length as usize]).map_err(|_| Error::PathUnsafe)?;
        let resolved = resolved.strip_prefix(r"\\?\").unwrap_or(&resolved);
        if !policy::same_path(resolved, &paths.target) { return Err(Error::PathUnsafe); }
        let destination: Vec<_> = paths.backup.encode_utf16().collect();
        let offset = std::mem::offset_of!(FILE_RENAME_INFO, FileName);
        let bytes = offset + destination.len() * size_of::<u16>();
        let mut storage = vec![0usize; bytes.div_ceil(size_of::<usize>())];
        let rename = storage.as_mut_ptr().cast::<FILE_RENAME_INFO>();
        unsafe {
            (*rename).Anonymous.ReplaceIfExists = false;
            (*rename).RootDirectory = null_mut();
            (*rename).FileNameLength = (destination.len() * size_of::<u16>()) as u32;
            std::ptr::copy_nonoverlapping(destination.as_ptr(), (*rename).FileName.as_mut_ptr(), destination.len());
        }
        if self.elapsed() >= TIME_LIMIT { return Err(Error::Deadline); }
        if unsafe { SetFileInformationByHandle(executable.0, FileRenameInfo, rename.cast::<c_void>(), bytes as u32) } == 0 { return Err(Error::Rename); }
        Ok(())
    }
    fn verify_parked(&mut self, paths: &Paths) -> Result<(), Error> {
        if open_checked(&paths.target, false, false)?.is_some() || open_checked(&paths.backup, false, false)?.is_none() { return Err(Error::Verification); }
        Ok(())
    }
}
