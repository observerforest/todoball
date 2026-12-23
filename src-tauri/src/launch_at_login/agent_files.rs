//! Keep every write relative to the inspected directory. A path lookup alone
//! cannot establish identity on a case-insensitive volume.
use super::{Check, Status};
use std::{
    ffi::{CStr, CString, OsStr},
    fs::{self, File, Metadata, OpenOptions},
    io::{self, Read, Write},
    os::{fd::{AsRawFd, FromRawFd}, unix::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}}},
    path::{Path, PathBuf},
};

pub(super) fn at_path(file: &File, path: &Path) -> bool {
    let mut bytes = [0u8; libc::PATH_MAX as usize];
    let rc = unsafe { libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, bytes.as_mut_ptr()) };
    rc == 0 && bytes.split(|&b| b == 0).next() == Some(path.as_os_str().as_bytes())
}

fn same(a: &Metadata, b: &Metadata) -> bool {
    a.dev() == b.dev() && a.ino() == b.ino()
}

fn local(meta: &Metadata, uid: u32) -> bool {
    meta.uid() == uid && meta.mode() & 0o022 == 0
}

fn temporary() -> CString {
    let parts = unsafe { [libc::arc4random(), libc::arc4random(), libc::arc4random()] };
    CString::new(format!(".com.threavity.todoball.{:08x}{:08x}{:08x}.tmp",
                         parts[0], parts[1], parts[2])).unwrap()
}

pub(super) struct Directory {
    file: File,
    path: PathBuf,
    uid: u32,
}

impl Directory {
    pub(super) fn open(path: &Path, uid: u32) -> Check<Option<Self>> {
        let meta = match fs::symlink_metadata(path) {
            Ok(meta) => meta,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(Status::Unavailable),
        };
        if !meta.is_dir() || !local(&meta, uid) { return Err(Status::Conflict); }
        let file = OpenOptions::new().read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW_ANY)
            .open(path).map_err(|_| Status::Conflict)?;
        if !same(&meta, &file.metadata().map_err(|_| Status::Unavailable)?) {
            return Err(Status::Conflict);
        }
        let folder = Self { file, path: path.to_owned(), uid };
        folder.verify()?;
        Ok(Some(folder))
    }

    fn verify(&self) -> Check<()> {
        let meta = self.file.metadata().map_err(|_| Status::Unavailable)?;
        if !local(&meta, self.uid) || !at_path(&self.file, &self.path) {
            return Err(Status::Conflict);
        }
        Ok(())
    }

    pub(super) fn create_agents_dir(&self) -> Check<()> {
        self.verify()?;
        let rc = unsafe { libc::mkdirat(self.file.as_raw_fd(), c"LaunchAgents".as_ptr(), 0o700) };
        if rc != 0 { return Err(Status::Unavailable); }
        self.verify()
    }

    fn open_file(&self, name: &CStr, flags: i32) -> Check<File> {
        self.verify()?;
        let flags = flags | libc::O_CLOEXEC | libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK;
        let fd = unsafe { libc::openat(self.file.as_raw_fd(), name.as_ptr(), flags, 0o600i32) };
        if fd < 0 { return Err(Status::Conflict); }
        // SAFETY: openat returned an owned descriptor.
        Ok(unsafe { File::from_raw_fd(fd) })
    }

    pub(super) fn inspect(&self, name: &CStr, bytes: &[u8]) -> Check<Option<File>> {
        self.verify()?;
        let path = self.path.join(OsStr::from_bytes(name.to_bytes()));
        let before = match fs::symlink_metadata(&path) {
            Ok(meta) => meta,
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(_) => return Err(Status::Unavailable),
        };
        let valid = |m: &Metadata| {
            m.is_file() && m.nlink() == 1 && local(m, self.uid) && same(m, &before)
                && m.len() == bytes.len() as u64
                && (m.ctime(), m.ctime_nsec()) == (before.ctime(), before.ctime_nsec())
        };
        if !valid(&before) { return Err(Status::Conflict); }
        let file = self.open_file(name, libc::O_RDONLY)?;
        if !valid(&file.metadata().map_err(|_| Status::Unavailable)?) || !at_path(&file, &path) {
            return Err(Status::Conflict);
        }
        let mut actual = Vec::new();
        (&file).take(before.len() + 1).read_to_end(&mut actual).map_err(|_| Status::Unavailable)?;
        if actual != bytes || !valid(&fs::symlink_metadata(path).map_err(|_| Status::Conflict)?) {
            return Err(Status::Conflict);
        }
        self.verify()?;
        Ok(Some(file))
    }

    fn matches(&self, name: &CStr, original: &File, bytes: &[u8]) -> Check<()> {
        let now = self.inspect(name, bytes)?.ok_or(Status::Conflict)?;
        if !same(&now.metadata().map_err(|_| Status::Unavailable)?,
                 &original.metadata().map_err(|_| Status::Unavailable)?) {
            return Err(Status::Conflict);
        }
        Ok(())
    }

    fn move_exclusive(&self, from: &CStr, to: &CStr) -> Check<()> {
        self.verify()?;
        let fd = self.file.as_raw_fd();
        if unsafe { libc::renameatx_np(fd, from.as_ptr(), fd, to.as_ptr(), libc::RENAME_EXCL) } != 0 {
            return Err(if io::Error::last_os_error().kind() == io::ErrorKind::AlreadyExists {
                Status::Conflict
            } else { Status::Unavailable });
        }
        Ok(())
    }

    fn discard(&self, name: &CStr, original: &File, bytes: &[u8]) -> Check<()> {
        self.matches(name, original, bytes)?;
        if unsafe { libc::unlinkat(self.file.as_raw_fd(), name.as_ptr(), 0) } != 0 {
            return Err(Status::Unavailable);
        }
        Ok(())
    }

    pub(super) fn install(&self, name: &CStr, bytes: &[u8]) -> Check<()> {
        if self.inspect(name, bytes)?.is_some() { return Err(Status::Conflict); }
        let temp = temporary();
        let mut file = self.open_file(&temp, libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL)?;
        if file.write_all(bytes).and_then(|_| file.sync_all()).is_err() {
            let len = file.metadata().map_err(|_| Status::Unavailable)?.len();
            if let Some(prefix) = bytes.get(..len as usize) {
                self.discard(&temp, &file, prefix)?;
            }
            return Err(Status::Unavailable);
        }
        self.matches(&temp, &file, bytes)?;
        if let Err(error) = self.move_exclusive(&temp, name) {
            self.discard(&temp, &file, bytes)?;
            return Err(error);
        }
        self.matches(name, &file, bytes)
    }

    pub(super) fn remove(&self, name: &CStr, bytes: &[u8]) -> Check<()> {
        let original = self.inspect(name, bytes)?.ok_or(Status::Conflict)?;
        let temp = temporary();
        self.matches(name, &original, bytes)?;
        self.move_exclusive(name, &temp)?;
        self.finish_removal(name, &temp, &original, bytes)
    }

    fn finish_removal(&self, name: &CStr, temp: &CStr, original: &File, bytes: &[u8]) -> Check<()> {
        if let Err(error) = self.discard(temp, original, bytes) {
            // A different file may have arrived immediately before the rename.
            // Try exactly once to return it without replacing any newer entry.
            if self.move_exclusive(temp, name).is_err() {
                eprintln!("Check ~/Library/LaunchAgents/{} for a retained login item",
                          temp.to_string_lossy());
                return Err(Status::Conflict);
            }
            return Err(error);
        }
        if self.inspect(name, bytes)?.is_some() { return Err(Status::Conflict); }
        Ok(())
    }
}

#[cfg(test)]
#[path = "agent_files_tests.rs"]
mod tests;
