//! One optional metadata snapshot after target handles have already been held.
//! Only immediate-parent basenames and creation times are queried; no parent
//! path, command line, token, ancestor traversal or termination rights.
use super::{parent_identity::verified_name, policy::TIME_LIMIT, windows_paths::Handle};
use std::{collections::{HashMap, HashSet}, mem::{size_of, zeroed}, time::Instant};
use windows_sys::Win32::{Foundation::{FILETIME, HANDLE, INVALID_HANDLE_VALUE, GetLastError, ERROR_NO_MORE_FILES}, System::{
    Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS},
    Threading::{OpenProcess, GetProcessTimes, PROCESS_QUERY_LIMITED_INFORMATION},
}};

fn created(handle: HANDLE, started: Instant) -> Option<u64> {
    if started.elapsed() >= TIME_LIMIT { return None; }
    let (mut creation, mut exit, mut kernel, mut user): (FILETIME, FILETIME, FILETIME, FILETIME) = unsafe { zeroed() };
    if unsafe { GetProcessTimes(handle, &mut creation, &mut exit, &mut kernel, &mut user) } == 0 || started.elapsed() >= TIME_LIMIT { return None; }
    Some(((creation.dwHighDateTime as u64) << 32) | creation.dwLowDateTime as u64)
}

fn each(snapshot: HANDLE, started: Instant, mut visit: impl FnMut(&PROCESSENTRY32W)) -> Option<()> {
    if started.elapsed() >= TIME_LIMIT { return None; }
    let mut entry: PROCESSENTRY32W = unsafe { zeroed() }; entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
    let mut available = unsafe { Process32FirstW(snapshot, &mut entry) }; let mut count = 0;
    while available != 0 {
        count += 1;
        if count > 65_536 || started.elapsed() >= TIME_LIMIT { return None; }
        visit(&entry);
        if started.elapsed() >= TIME_LIMIT { return None; }
        available = unsafe { Process32NextW(snapshot, &mut entry) };
    }
    (unsafe { GetLastError() } == ERROR_NO_MORE_FILES && started.elapsed() < TIME_LIMIT).then_some(())
}

pub(super) fn names(targets: &[(u32, HANDLE)], started: Instant) -> Vec<Option<String>> {
    let missing = || vec![None; targets.len()];
    if targets.is_empty() || targets.len() > 64 || started.elapsed() >= TIME_LIMIT { return missing(); }
    // Target handles predate this snapshot, so these child PIDs cannot be reused
    // underneath its parent relationship records.
    let raw = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if raw == INVALID_HANDLE_VALUE { return missing(); }
    let snapshot = Handle(raw);
    let children: HashSet<_> = targets.iter().map(|(pid, _)| *pid).collect();
    let mut parents = HashMap::new();
    if each(snapshot.0, started, |entry| {
        if children.contains(&entry.th32ProcessID) && entry.th32ParentProcessID != 0 && entry.th32ParentProcessID != entry.th32ProcessID {
            parents.insert(entry.th32ProcessID, entry.th32ParentProcessID);
        }
    }).is_none() { return missing(); }
    let wanted: HashSet<_> = parents.values().copied().collect();
    let mut labels = HashMap::new();
    if each(snapshot.0, started, |entry| {
        if !wanted.contains(&entry.th32ProcessID) || started.elapsed() >= TIME_LIMIT { return; }
        let end = entry.szExeFile.iter().position(|c| *c == 0).unwrap_or(entry.szExeFile.len());
        let Ok(name) = String::from_utf16(&entry.szExeFile[..end]) else { return; };
        let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, entry.th32ProcessID) };
        if raw.is_null() { return; }
        let handle = Handle(raw);
        if let Some(time) = created(handle.0, started) { labels.insert(entry.th32ProcessID, (handle, time, name)); }
    }).is_none() { return missing(); }
    targets.iter().map(|(pid, handle)| {
        let parent = parents.get(pid)?;
        let (_, parent_created, name) = labels.get(parent)?;
        verified_name(created(*handle, started)?, *parent_created, name)
    }).collect()
}
