//! Resolve an installation once, then bind maintenance to directory/file handles.
//! Ancestors may be redirected; the final MCP directory and executable may not.
use super::{diagnostics::fail, policy::{self, Error, Paths, EXECUTABLE, TIME_LIMIT}};
use std::{ffi::c_void, mem::{size_of, zeroed}, ptr::{null, null_mut}, time::Instant};
use windows_sys::Win32::{
    Foundation::{CloseHandle, GetLastError, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND, HANDLE, INVALID_HANDLE_VALUE},
    Storage::FileSystem::{CreateFileW, GetFileInformationByHandle, GetFileInformationByHandleEx, GetFinalPathNameByHandleW, GetFileType, SetFileInformationByHandle,
        BY_HANDLE_FILE_INFORMATION, FILE_ID_INFO, FileIdInfo, FILE_TYPE_DISK, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
        FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_WRITE_DATA, DELETE,
        FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_SHARE_DELETE, OPEN_EXISTING, FILE_RENAME_INFO, FileRenameInfo},
};

pub(super) struct Handle(pub HANDLE);
impl Drop for Handle { fn drop(&mut self) { unsafe { CloseHandle(self.0); } } }
pub(super) fn wide(value: &str) -> Vec<u16> { value.encode_utf16().chain(Some(0)).collect() }
const DIRECTORY: &str = "mcp/bin/win-x64";
const EXE: &str = "mcp/bin/win-x64/todoball-mcp.exe";
const BACKUP: &str = "mcp/bin/win-x64/backup";

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Identity { volume: u64, file: [u8; 16] }

pub(super) fn identity(handle: HANDLE, stage: &'static str, level: &'static str) -> Result<Identity, Error> {
    let mut value: FILE_ID_INFO = unsafe { zeroed() };
    if unsafe { GetFileInformationByHandleEx(handle, FileIdInfo, (&mut value as *mut FILE_ID_INFO).cast(), size_of::<FILE_ID_INFO>() as u32) } == 0 {
        let code = unsafe { GetLastError() };
        return Err(fail(Error::PathUnsafe, stage, level, "GetFileInformationByHandleEx", Some(code), "file-id-unavailable"));
    }
    // FileIdInfo supplies the 128-bit ID required on ReFS as well as NTFS.
    Ok(Identity { volume: value.VolumeSerialNumber, file: value.FileId.Identifier })
}

fn open(path: &str, directory: bool, exclusive: bool, stage: &'static str, level: &'static str) -> Result<Option<Handle>, Error> {
    let desired = FILE_READ_ATTRIBUTES | if exclusive { FILE_WRITE_DATA | DELETE } else { 0 };
    let sharing = if exclusive { 0 } else { FILE_SHARE_READ | FILE_SHARE_WRITE | if directory { 0 } else { FILE_SHARE_DELETE } };
    let raw = unsafe { CreateFileW(wide(path).as_ptr(), desired, sharing, null(), OPEN_EXISTING,
        FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS, null_mut()) };
    if raw == INVALID_HANDLE_VALUE {
        let code = unsafe { GetLastError() };
        return if code == ERROR_FILE_NOT_FOUND || code == ERROR_PATH_NOT_FOUND { Ok(None) }
        else { Err(fail(Error::PathUnsafe, stage, level, "CreateFileW", Some(code), "open-failed")) };
    }
    let handle = Handle(raw);
    let kind = unsafe { GetFileType(raw) };
    if kind != FILE_TYPE_DISK {
        let code = if kind == 0 { Some(unsafe { GetLastError() }) } else { None };
        return Err(fail(Error::PathUnsafe, stage, level, "GetFileType", code, "not-disk"));
    }
    let mut information: BY_HANDLE_FILE_INFORMATION = unsafe { zeroed() };
    if unsafe { GetFileInformationByHandle(raw, &mut information) } == 0 {
        let code = unsafe { GetLastError() };
        return Err(fail(Error::PathUnsafe, stage, level, "GetFileInformationByHandle", Some(code), "attributes-unavailable"));
    }
    if information.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
        return Err(fail(Error::PathUnsafe, stage, level, "attributes", None, "leaf-reparse-point"));
    }
    if (information.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != directory {
        return Err(fail(Error::PathUnsafe, stage, level, "attributes", None, "wrong-file-type"));
    }
    Ok(Some(handle))
}

fn required(path: &str, directory: bool, exclusive: bool, stage: &'static str, level: &'static str) -> Result<Handle, Error> {
    open(path, directory, exclusive, stage, level)?.ok_or_else(|| fail(Error::PathUnsafe, stage, level, "CreateFileW", None, "path-disappeared"))
}

pub(super) fn final_path(handle: HANDLE, stage: &'static str, level: &'static str) -> Result<String, Error> {
    let mut text = vec![0u16; 32_768];
    let length = unsafe { GetFinalPathNameByHandleW(handle, text.as_mut_ptr(), text.len() as u32, 0) };
    if length == 0 {
        let code = unsafe { GetLastError() };
        return Err(fail(Error::PathUnsafe, stage, level, "GetFinalPathNameByHandleW", Some(code), "resolve-failed"));
    }
    if length as usize >= text.len() { return Err(fail(Error::PathUnsafe, stage, level, "GetFinalPathNameByHandleW", None, "path-too-long")); }
    let value = String::from_utf16(&text[..length as usize]).map_err(|_| fail(Error::PathUnsafe, stage, level, "GetFinalPathNameByHandleW", None, "invalid-utf16"))?;
    let value = value.strip_prefix(r"\\?\").unwrap_or(&value);
    // Preserve the existing local-drive scope; do not introduce remote shares.
    let bytes = value.as_bytes();
    if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || &bytes[1..3] != b":\\" {
        return Err(fail(Error::PathUnsafe, stage, level, "GetFinalPathNameByHandleW", None, "not-local-drive"));
    }
    Ok(value.into())
}

pub(super) struct Binding {
    original_directory: String,
    resolved_directory: String,
    directory: Handle,
    directory_id: Identity,
    target_id: Identity,
    pub paths: Paths,
}
impl Binding {
    pub fn inspect(input: &Paths) -> Result<Option<Self>, Error> {
        let parent = input.target.rsplit_once('\\').ok_or(Error::Path)?.0;
        // Only the final directory is checked for reparse attributes. Opening it
        // follows junctions/symlinks in ancestors, including redirected AppData.
        let directory = open(parent, true, false, "validate", DIRECTORY)?;
        if directory.is_none() {
            if open(&input.target, false, false, "validate", EXE)?.is_some() || open(&input.backup, false, false, "validate", BACKUP)?.is_some() {
                return Err(fail(Error::PathUnsafe, "validate", DIRECTORY, "binding", None, "missing-directory-with-file"));
            }
            return Ok(None);
        }
        let directory = directory.unwrap();
        let directory_id = identity(directory.0, "validate", DIRECTORY)?;
        let resolved_directory = final_path(directory.0, "validate", DIRECTORY)?;
        let backup_name = input.backup.rsplit_once('\\').ok_or(Error::Path)?.1;
        let paths = Paths { root: input.root.clone(), target: format!(r"{resolved_directory}\{EXECUTABLE}"), backup: format!(r"{resolved_directory}\{backup_name}") };
        if open(&paths.backup, false, false, "validate", BACKUP)?.is_some() { return Err(fail(Error::BackupExists, "validate", BACKUP, "exists", None, "backup-exists")); }
        let Some(target) = open(&paths.target, false, false, "validate", EXE)? else { return Ok(None); };
        let target_id = identity(target.0, "validate", EXE)?;
        if !policy::same_path(&final_path(target.0, "validate", EXE)?, &paths.target) {
            return Err(fail(Error::PathUnsafe, "validate", EXE, "binding", None, "resolved-target-mismatch"));
        }
        // Only directory handles are retained; a target read handle would block
        // the later share=0 open and make the maintenance reject itself.
        drop(target);
        let value = Self { original_directory: parent.into(), resolved_directory, directory, directory_id, target_id, paths };
        value.verify_target("validate")?;
        Ok(Some(value))
    }

    fn verify_directories(&self, stage: &'static str) -> Result<(), Error> {
        if identity(self.directory.0, stage, DIRECTORY)? != self.directory_id {
            return Err(fail(Error::Identity, stage, DIRECTORY, "FileIdInfo", None, "held-directory-changed"));
        }
        for path in [&self.original_directory, &self.resolved_directory] {
            let handle = required(path, true, false, stage, DIRECTORY)?;
            if identity(handle.0, stage, DIRECTORY)? != self.directory_id {
                return Err(fail(Error::Identity, stage, DIRECTORY, "FileIdInfo", None, "directory-changed"));
            }
        }
        Ok(())
    }

    pub fn verify_target(&self, stage: &'static str) -> Result<(), Error> {
        self.verify_directories(stage)?;
        let target = required(&self.paths.target, false, false, stage, EXE)?;
        self.check_target(target.0, stage)
    }

    fn check_target(&self, handle: HANDLE, stage: &'static str) -> Result<(), Error> {
        if identity(handle, stage, EXE)? != self.target_id || !policy::same_path(&final_path(handle, stage, EXE)?, &self.paths.target) {
            return Err(fail(Error::Identity, stage, EXE, "FileIdInfo", None, "target-changed"));
        }
        Ok(())
    }

    pub fn resolve_image(&self, image: &str) -> Result<String, Error> {
        self.verify_target("process-image")?;
        let handle = required(image, false, false, "process-image", "process-image")?;
        let path = final_path(handle.0, "process-image", "process-image")?;
        if policy::same_path(&path, &self.paths.target) { self.check_target(handle.0, "process-image")?; }
        Ok(path)
    }

    pub fn park(&self, started: Instant) -> Result<(), Error> {
        self.verify_target("park")?;
        if open(&self.paths.backup, false, false, "park", BACKUP)?.is_some() { return Err(fail(Error::BackupExists, "park", BACKUP, "exists", None, "backup-exists")); }
        let executable = required(&self.paths.target, false, true, "park", EXE).map_err(|_| Error::Rename)?;
        self.check_target(executable.0, "park")?;
        // Win32 receives the already-resolved absolute destination. Using a
        // directory handle with a relative name returned ERROR_INVALID_PARAMETER
        // on Windows CI. Keep the directory handle alive and recheck both paths.
        let destination: Vec<_> = self.paths.backup.encode_utf16().collect();
        let offset = std::mem::offset_of!(FILE_RENAME_INFO, FileName);
        let bytes = offset + (destination.len() + 1) * size_of::<u16>();
        let mut storage = vec![0usize; bytes.div_ceil(size_of::<usize>())];
        let rename = storage.as_mut_ptr().cast::<FILE_RENAME_INFO>();
        unsafe {
            (*rename).Anonymous.ReplaceIfExists = false;
            (*rename).RootDirectory = null_mut();
            (*rename).FileNameLength = (destination.len() * size_of::<u16>()) as u32;
            std::ptr::copy_nonoverlapping(destination.as_ptr(), (*rename).FileName.as_mut_ptr(), destination.len());
        }
        self.verify_directories("park")?;
        if started.elapsed() >= TIME_LIMIT { return Err(fail(Error::Deadline, "park", EXE, "deadline", None, "deadline-exceeded")); }
        if unsafe { SetFileInformationByHandle(executable.0, FileRenameInfo, rename.cast::<c_void>(), bytes as u32) } == 0 {
            let code = unsafe { GetLastError() };
            return Err(fail(Error::Rename, "park", BACKUP, "SetFileInformationByHandle", Some(code), "rename-failed"));
        }
        Ok(())
    }

    pub fn verify_parked(&self) -> Result<(), Error> {
        self.verify_directories("verify")?;
        if open(&self.paths.target, false, false, "verify", EXE)?.is_some() {
            return Err(fail(Error::Verification, "verify", EXE, "exists", None, "old-path-still-present"));
        }
        let backup = required(&self.paths.backup, false, false, "verify", BACKUP)?;
        if identity(backup.0, "verify", BACKUP)? != self.target_id {
            return Err(fail(Error::Verification, "verify", BACKUP, "FileIdInfo", None, "backup-identity-mismatch"));
        }
        Ok(())
    }
}

#[cfg(test)]
#[path = "windows_paths_tests.rs"]
mod tests;
