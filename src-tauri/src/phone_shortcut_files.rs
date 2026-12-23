//! Pin the directory and each inspected file while preparing an installation.
use super::{Result, CONFLICT, FAILED};
use std::{
    ffi::{c_char, c_int, c_uint, CString},
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read, Write},
    os::{
        fd::{AsRawFd, FromRawFd},
        macos::fs::MetadataExt as _,
        unix::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}},
    },
    path::Path,
};

// Darwin's descriptor-relative operations keep writes in the inspected folder.
extern "C" {
    fn geteuid() -> c_uint;
    fn fcntl(fd: c_int, cmd: c_int, ...) -> c_int;
    fn mkdirat(dir: c_int, name: *const c_char, mode: u16) -> c_int;
    fn openat(dir: c_int, name: *const c_char, flags: c_int, ...) -> c_int;
    fn renameatx_np(dir: c_int, from: *const c_char, dest: c_int, to: *const c_char, flags: c_uint) -> c_int;
    fn unlinkat(dir: c_int, name: *const c_char, flags: c_int) -> c_int;
    fn arc4random() -> c_uint;
}

const O_NOFOLLOW_ANY: c_int = 0x20000000;
const O_DIRECTORY: c_int = 0x00100000;
const O_NONBLOCK: c_int = 0x0004;
const O_CLOEXEC: c_int = 0x01000000;
const O_CREAT: c_int = 0x0200;
const O_EXCL: c_int = 0x0800;
const O_RDWR: c_int = 0x0002;
const SF_DATALESS: u32 = 0x40000000;
const F_GETPATH: c_int = 50;
pub(super) const RENAME_SWAP: c_uint = 2;
pub(super) const RENAME_EXCL: c_uint = 4;

fn local(meta: &Metadata) -> bool {
    meta.uid() == unsafe { geteuid() } && meta.st_flags() & SF_DATALESS == 0
}

fn same(a: &Metadata, b: &Metadata) -> bool {
    a.dev() == b.dev() && a.ino() == b.ino()
}

// A case-insensitive lookup alone cannot establish the installed filename.
fn at_path(file: &File, path: &Path) -> bool {
    let mut buffer = [0u8; 1024]; // Darwin MAXPATHLEN
    let result = unsafe { fcntl(file.as_raw_fd(), F_GETPATH, buffer.as_mut_ptr()) };
    result == 0 && buffer.split(|&byte| byte == 0).next() == Some(path.as_os_str().as_bytes())
}

fn component(name: &str) -> Result<CString> {
    if Path::new(name).file_name() != Some(name.as_ref()) {
        return Err(CONFLICT);
    }
    CString::new(name).map_err(|_| CONFLICT)
}

pub(super) struct Snapshot {
    pub file: File,
    pub bytes: Vec<u8>,
}

pub(crate) struct Folder<'a> {
    pub(super) path: &'a Path,
    handle: File,
}

impl<'a> Folder<'a> {
    pub(crate) fn open(path: &'a Path) -> Result<Self> {
        let before = fs::symlink_metadata(path).map_err(|_| CONFLICT)?;
        if !before.is_dir() || !local(&before) { return Err(CONFLICT); }
        let handle = OpenOptions::new().read(true).custom_flags(O_DIRECTORY | O_NOFOLLOW_ANY)
            .open(path).map_err(|_| CONFLICT)?;
        if !same(&before, &handle.metadata().map_err(|_| FAILED)?) { return Err(CONFLICT); }
        let folder = Self { path, handle };
        folder.check()?;
        Ok(folder)
    }

    pub(crate) fn open_download(path: &'a Path) -> Result<Self> {
        if let Err(error) = fs::symlink_metadata(path) {
            if error.kind() != io::ErrorKind::NotFound { return Err(FAILED); }
            let parent = Self::open(path.parent().ok_or(FAILED)?)?;
            let leaf = component(path.file_name().and_then(|n| n.to_str()).ok_or(FAILED)?)?;
            if unsafe { mkdirat(parent.handle.as_raw_fd(), leaf.as_ptr(), 0o755) } != 0 {
                return Err(FAILED);
            }
        }
        Self::open(path)
    }

    fn check(&self) -> Result<()> {
        let meta = fs::symlink_metadata(self.path).map_err(|_| CONFLICT)?;
        if !meta.is_dir() || !local(&meta) || !same(&meta, &self.handle.metadata().map_err(|_| FAILED)?)
            || !at_path(&self.handle, self.path) {
            return Err(CONFLICT);
        }
        Ok(())
    }

    pub(super) fn inspect(
        &self,
        name: &str,
        allowed: &[&[u8]],
    ) -> Result<Option<Snapshot>> {
        self.check()?;
        component(name)?;
        match fs::symlink_metadata(self.path.join(format!(".{name}.icloud"))) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            _ => return Err(CONFLICT),
        }
        let path = self.path.join(name);
        let before = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(FAILED),
        };
        let valid = |m: &Metadata| {
            m.is_file() && m.nlink() == 1 && local(m) && same(&before, m)
                && before.len() == m.len()
                && (before.ctime(), before.ctime_nsec()) == (m.ctime(), m.ctime_nsec())
        };
        if !valid(&before) || !allowed.iter().any(|bytes| bytes.len() as u64 == before.len()) {
            return Err(CONFLICT);
        }

        let file = OpenOptions::new().read(true).custom_flags(O_NOFOLLOW_ANY | O_NONBLOCK)
            .open(&path).map_err(|_| CONFLICT)?;
        if !valid(&file.metadata().map_err(|_| FAILED)?) || !at_path(&file, &path) {
            return Err(CONFLICT);
        }
        // Only read a known installer length, plus one byte to catch growth.
        let mut bytes = Vec::new();
        (&file).take(before.len() + 1).read_to_end(&mut bytes).map_err(|_| FAILED)?;
        if bytes.len() as u64 != before.len() || !allowed.contains(&bytes.as_slice())
            || !valid(&fs::symlink_metadata(path).map_err(|_| CONFLICT)?) {
            return Err(CONFLICT);
        }
        self.check()?;
        Ok(Some(Snapshot { file, bytes }))
    }

    pub(super) fn verify(&self, name: &str, expected: &File, bytes: &[u8]) -> Result<()> {
        let actual = self.inspect(name, &[bytes])?.ok_or(CONFLICT)?;
        if !same(&actual.file.metadata().map_err(|_| FAILED)?, &expected.metadata().map_err(|_| FAILED)?) {
            return Err(CONFLICT);
        }
        Ok(())
    }

    pub(super) fn stage(&self, bytes: &[u8]) -> Result<(String, File)> {
        self.check()?;
        let name = unsafe { format!(".{:08x}{:08x}{:08x}.tmp", arc4random(), arc4random(), arc4random()) };
        let leaf = component(&name)?;
        let flags = O_CREAT | O_EXCL | O_CLOEXEC | O_RDWR | O_NOFOLLOW_ANY;
        let fd = unsafe { openat(self.handle.as_raw_fd(), leaf.as_ptr(), flags, 0o600 as c_int) };
        if fd < 0 { return Err(FAILED); }
        // SAFETY: openat just returned a new descriptor owned by this call.
        let mut file = unsafe { File::from_raw_fd(fd) };
        if file.write_all(bytes).and_then(|_| file.sync_all()).is_err() {
            let length = file.metadata().map_err(|_| FAILED)?.len();
            if let Some(prefix) = bytes.get(..length as usize) {
                let _ = self.discard(&name, &file, prefix);
            }
            return Err(FAILED);
        }
        Ok((name, file))
    }

    pub(super) fn rename(&self, from: &str, to: &str, flags: c_uint) -> Result<()> {
        let (from, to) = (component(from)?, component(to)?);
        let dir = self.handle.as_raw_fd();
        if unsafe { renameatx_np(dir, from.as_ptr(), dir, to.as_ptr(), flags) } != 0 {
            return Err(if io::Error::last_os_error().kind() == io::ErrorKind::AlreadyExists {
                CONFLICT
            } else { FAILED });
        }
        Ok(())
    }

    /// Never let temporary-file cleanup blindly unlink whatever the exchange displaced.
    pub(super) fn discard(&self, name: &str, file: &File, bytes: &[u8]) -> Result<()> {
        let leaf = component(name)?;
        self.verify(name, file, bytes)?;
        if unsafe { unlinkat(self.handle.as_raw_fd(), leaf.as_ptr(), 0) } != 0 {
            return Err(FAILED);
        }
        Ok(())
    }
}
