//! Handle-bound metadata IO. No process enumeration or process termination.
use super::{diagnostics::fail, policy::{same_path, Error, TIME_LIMIT}, report::MAX_BYTES,
    windows_paths::{self, Handle, Identity, wide}};
use std::{mem::{size_of, zeroed}, ptr::{null, null_mut}, time::Instant};
use windows_sys::Win32::{Foundation::{GetLastError, HANDLE, INVALID_HANDLE_VALUE, ERROR_FILE_NOT_FOUND, ERROR_PATH_NOT_FOUND}, Storage::FileSystem::{
    CreateFileW, GetFileType, GetFileInformationByHandle, GetFileSizeEx, ReadFile, WriteFile, FlushFileBuffers, SetFileInformationByHandle,
    BY_HANDLE_FILE_INFORMATION, FILE_DISPOSITION_INFO, FILE_RENAME_INFO, FileDispositionInfo, FileRenameInfo,
    FILE_TYPE_DISK, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_OPEN_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_READ_ATTRIBUTES, FILE_READ_DATA, FILE_WRITE_DATA, DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_SHARE_DELETE, CREATE_NEW, OPEN_EXISTING,
}};

pub(super) struct Budget { started: Instant, #[cfg(test)] expired: std::cell::Cell<bool> }
impl Budget {
    pub fn new(started: Instant) -> Self { Self { started, #[cfg(test)] expired: std::cell::Cell::new(false) } }
    pub fn check(&self) -> Result<(), Error> {
        #[cfg(test)] if self.expired.get() { return Err(Error::Deadline); }
        if self.started.elapsed() >= TIME_LIMIT { Err(Error::Deadline) } else { Ok(()) }
    }
    #[cfg(test)] pub fn expire(&self) { self.expired.set(true); }
}

fn api(operation: &'static str) -> Error {
    fail(Error::Report, "notice", "installer-metadata", operation, Some(unsafe { GetLastError() }), "metadata-io-failed")
}
fn id(handle: HANDLE, budget: &Budget) -> Result<Identity, Error> {
    budget.check()?;
    let result = windows_paths::identity(handle, "notice", "installer-metadata")?;
    budget.check()?; Ok(result)
}
fn resolved(handle: HANDLE, budget: &Budget) -> Result<String, Error> {
    budget.check()?;
    let result = windows_paths::final_path(handle, "notice", "installer-metadata")?;
    budget.check()?; Ok(result)
}
fn regular(handle: HANDLE, directory: bool, budget: &Budget) -> Result<(), Error> {
    budget.check()?;
    if unsafe { GetFileType(handle) } != FILE_TYPE_DISK { return Err(Error::Report); }
    budget.check()?;
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { zeroed() };
    if unsafe { GetFileInformationByHandle(handle, &mut info) } == 0 { return Err(api("GetFileInformationByHandle")); }
    budget.check()?;
    if info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0 || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != directory { return Err(Error::PathUnsafe); }
    Ok(())
}
fn open(path: &str, access: u32, sharing: u32, disposition: u32, directory: bool, follow_leaf: bool, budget: &Budget) -> Result<Option<Handle>, Error> {
    budget.check()?;
    let raw = unsafe { CreateFileW(wide(path).as_ptr(), access, sharing, null(), disposition,
        (if follow_leaf { 0 } else { FILE_FLAG_OPEN_REPARSE_POINT }) | if directory { FILE_FLAG_BACKUP_SEMANTICS } else { 0 }, null_mut()) };
    if raw == INVALID_HANDLE_VALUE {
        let code = unsafe { GetLastError() };
        budget.check()?;
        return if disposition == OPEN_EXISTING && matches!(code, ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND) { Ok(None) }
            else { Err(fail(Error::Report, "notice", "installer-metadata", "CreateFileW", Some(code), "open-failed")) };
    }
    let handle = Handle(raw); budget.check()?;
    regular(handle.0, directory, budget)?;
    Ok(Some(handle))
}

pub(super) struct Directory { original: String, pub resolved: String, handle: Handle, identity: Identity, follow_original: bool }
impl Directory {
    pub fn bind(path: &str, budget: &Budget) -> Result<Self, Error> { Self::bind_with(path, false, budget) }
    // Installation ancestors may be redirected, including the marker's parent.
    // Bind their resolved directory, then recheck both spellings before IO.
    pub fn bind_installation(path: &str, budget: &Budget) -> Result<Self, Error> { Self::bind_with(path, true, budget) }
    fn bind_with(path: &str, follow_original: bool, budget: &Budget) -> Result<Self, Error> {
        let handle = open(path, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE, OPEN_EXISTING, true, follow_original, budget)?.ok_or(Error::Report)?;
        let identity = id(handle.0, budget)?;
        let resolved = resolved(handle.0, budget)?;
        let value = Self { original: path.into(), resolved, handle, identity, follow_original };
        value.verify(budget)?; Ok(value)
    }
    pub fn verify(&self, budget: &Budget) -> Result<(), Error> {
        if id(self.handle.0, budget)? != self.identity { return Err(Error::Identity); }
        for (path, follow) in [(&self.original, self.follow_original), (&self.resolved, false)] {
            let handle = open(path, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE, OPEN_EXISTING, true, follow, budget)?.ok_or(Error::Identity)?;
            if id(handle.0, budget)? != self.identity { return Err(Error::Identity); }
        }
        Ok(())
    }
    fn path(&self, name: &str) -> Result<String, Error> {
        if !super::report::valid_parent_name(name) { return Err(Error::Path); }
        Ok(format!(r"{}\{name}", self.resolved))
    }
    pub fn read(&self, name: &str, budget: &Budget) -> Result<File, Error> {
        self.verify(budget)?;
        let path = self.path(name)?;
        let handle = open(&path, FILE_READ_DATA | FILE_READ_ATTRIBUTES, FILE_SHARE_READ, OPEN_EXISTING, false, false, budget)?.ok_or(Error::Report)?;
        File::bind(handle, path, false, budget)
    }
    pub fn create(&self, name: &str, budget: &Budget) -> Result<File, Error> {
        self.verify(budget)?;
        let path = self.path(name)?;
        budget.check()?;
        let raw = unsafe { CreateFileW(wide(&path).as_ptr(), FILE_WRITE_DATA | FILE_READ_ATTRIBUTES | DELETE, FILE_SHARE_READ,
            null(), CREATE_NEW, FILE_FLAG_OPEN_REPARSE_POINT, null_mut()) };
        if raw == INVALID_HANDLE_VALUE { return Err(api("CreateFileW")); }
        // Establish cleanup before even the first post-call deadline/type check.
        let mut file = File { handle: Handle(raw), path, identity: None, remove_on_drop: true };
        budget.check()?; regular(file.handle.0, false, budget)?;
        file.identity = Some(id(file.handle.0, budget)?);
        file.verify(budget)?; Ok(file)
    }
    pub fn check_existing(&self, name: &str, budget: &Budget) -> Result<(), Error> {
        self.verify(budget)?;
        // Only inspect the old leaf. It must not block the later atomic replace.
        let handle = open(&self.path(name)?, FILE_READ_ATTRIBUTES, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, OPEN_EXISTING, false, false, budget)?;
        drop(handle); budget.check()
    }
}

pub(super) struct File { handle: Handle, path: String, identity: Option<Identity>, remove_on_drop: bool }
impl File {
    fn bind(handle: Handle, path: String, remove_on_drop: bool, budget: &Budget) -> Result<Self, Error> {
        let identity = Some(id(handle.0, budget)?);
        let value = Self { handle, path, identity, remove_on_drop };
        value.verify(budget)?; Ok(value)
    }
    pub fn verify(&self, budget: &Budget) -> Result<(), Error> {
        regular(self.handle.0, false, budget)?;
        if Some(id(self.handle.0, budget)?) != self.identity || !same_path(&resolved(self.handle.0, budget)?, &self.path) { return Err(Error::Identity); }
        Ok(())
    }
    fn size(&self, budget: &Budget) -> Result<usize, Error> {
        budget.check()?; let mut size = 0;
        if unsafe { GetFileSizeEx(self.handle.0, &mut size) } == 0 { return Err(api("GetFileSizeEx")); }
        budget.check()?;
        if size < 0 || size as u64 > MAX_BYTES as u64 { return Err(Error::Report); }
        Ok(size as usize)
    }
    pub fn read(&self, budget: &Budget) -> Result<Vec<u8>, Error> {
        self.verify(budget)?; let expected = self.size(budget)?;
        let mut bytes = vec![0; expected + 1]; let mut count = 0;
        budget.check()?;
        if unsafe { ReadFile(self.handle.0, bytes.as_mut_ptr(), bytes.len() as u32, &mut count, null_mut()) } == 0 { return Err(api("ReadFile")); }
        budget.check()?;
        if count as usize != expected { return Err(Error::Report); }
        self.verify(budget)?; bytes.truncate(expected); Ok(bytes)
    }
    pub fn write(&self, bytes: &[u8], budget: &Budget) -> Result<(), Error> {
        if bytes.len() > MAX_BYTES { return Err(Error::Report); }
        self.verify(budget)?; let mut written = 0;
        budget.check()?;
        if unsafe { WriteFile(self.handle.0, bytes.as_ptr(), bytes.len() as u32, &mut written, null_mut()) } == 0 { return Err(api("WriteFile")); }
        budget.check()?;
        if written as usize != bytes.len() { return Err(Error::Report); }
        if unsafe { FlushFileBuffers(self.handle.0) } == 0 { return Err(api("FlushFileBuffers")); }
        budget.check()?;
        if self.size(budget)? != bytes.len() { return Err(Error::Report); }
        self.verify(budget)
    }
    pub fn keep(&mut self) { self.remove_on_drop = false; }
    /// Success is the commit point. Cleanup is disarmed before any fallible check.
    pub fn replace(&mut self, directory: &Directory, name: &str, budget: &Budget) -> Result<(), Error> {
        directory.verify(budget)?; self.verify(budget)?;
        let path = directory.path(name)?;
        let destination: Vec<_> = path.encode_utf16().collect();
        let offset = std::mem::offset_of!(FILE_RENAME_INFO, FileName);
        let bytes = offset + (destination.len() + 1) * size_of::<u16>();
        let mut storage = vec![0usize; bytes.div_ceil(size_of::<usize>())];
        let rename = storage.as_mut_ptr().cast::<FILE_RENAME_INFO>();
        unsafe {
            (*rename).Anonymous.ReplaceIfExists = true; (*rename).RootDirectory = null_mut();
            (*rename).FileNameLength = (destination.len() * size_of::<u16>()) as u32;
            std::ptr::copy_nonoverlapping(destination.as_ptr(), (*rename).FileName.as_mut_ptr(), destination.len());
        }
        budget.check()?;
        if unsafe { SetFileInformationByHandle(self.handle.0, FileRenameInfo, rename.cast(), bytes as u32) } == 0 { return Err(api("FileRenameInfo")); }
        self.remove_on_drop = false; self.path = path;
        // The caller distinguishes post-commit failures, including deadline overrun.
        Ok(())
    }
}
impl Drop for File {
    fn drop(&mut self) {
        if self.remove_on_drop {
            let disposition = FILE_DISPOSITION_INFO { DeleteFile: true };
            if unsafe { SetFileInformationByHandle(self.handle.0, FileDispositionInfo, (&disposition as *const FILE_DISPOSITION_INFO).cast(), size_of::<FILE_DISPOSITION_INFO>() as u32) } == 0 {
                api("FileDispositionInfo");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn directory_binding_mismatch_refuses_metadata_creation_without_touching_either_root() {
        let root = std::env::temp_dir().join(format!("TodoBall notice binding {}", uuid::Uuid::new_v4()));
        let original = root.join("original"); let other = root.join("other");
        fs::create_dir_all(&original).unwrap(); fs::create_dir_all(&other).unwrap();
        let budget = Budget::new(Instant::now());
        let mut directory = Directory::bind_installation(original.to_str().unwrap(), &budget).unwrap();
        directory.original = other.to_str().unwrap().into();
        assert!(matches!(directory.verify(&budget), Err(Error::Identity)));
        assert!(directory.create("reconnect-notice.synthetic.tmp", &budget).is_err());
        assert_eq!(fs::read_dir(&original).unwrap().count(), 0);
        assert_eq!(fs::read_dir(&other).unwrap().count(), 0);
        drop(directory); fs::remove_dir_all(root).unwrap();
    }
}
