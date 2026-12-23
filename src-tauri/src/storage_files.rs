//! Local state and first-use files. Pin the verified directory for exclusive publication.
use std::ffi::CString;
use std::fs::{self, DirBuilder, File, Metadata, OpenOptions};
use std::io::{ErrorKind, Read, Write};
use std::os::fd::{AsRawFd, FromRawFd};
use std::os::macos::fs::MetadataExt as _;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt};
use std::path::{Component, Path};

use super::UNAVAILABLE;

fn owned(meta: &Metadata) -> bool {
    meta.uid() == unsafe { libc::geteuid() } && meta.mode() & 0o022 == 0
}

pub(crate) fn dataless(meta: &Metadata) -> bool {
    meta.st_flags() & 0x40000000 != 0
}

pub(crate) fn same(a: &Metadata, b: &Metadata) -> bool {
    a.dev() == b.dev() && a.ino() == b.ino()
}

pub(crate) fn regular(path: &Path) -> Result<Option<Metadata>, String> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.is_file() && meta.nlink() == 1 && owned(&meta) => Ok(Some(meta)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        _ => Err(UNAVAILABLE.into()),
    }
}

/// Only inspect descendants of this account's home. Never resolve a linked ancestor.
pub(crate) fn directory(home: &Path, path: &Path) -> Result<Option<Metadata>, String> {
    let mut here = home.to_path_buf();
    let inspect = |here: &Path| match fs::symlink_metadata(here) {
        Ok(meta) if meta.is_dir() && owned(&meta) => Ok(Some(meta)),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(None),
        _ => Err(UNAVAILABLE.to_owned()),
    };
    if !home.is_absolute() { return Err(UNAVAILABLE.into()); }
    let mut last = inspect(home)?.ok_or(UNAVAILABLE)?;
    for part in path.strip_prefix(home).map_err(|_| UNAVAILABLE)?.components() {
        let Component::Normal(name) = part else { return Err(UNAVAILABLE.into()); };
        here.push(name);
        let Some(meta) = inspect(&here)? else { return Ok(None); };
        last = meta;
    }
    Ok(Some(last))
}

pub(crate) fn ensure(home: &Path, path: &Path) -> Result<Metadata, String> {
    if let Some(metadata) = directory(home, path)? { return Ok(metadata); }
    let parent = path.parent().ok_or(UNAVAILABLE)?;
    directory(home, parent)?.ok_or(UNAVAILABLE)?;
    match DirBuilder::new().mode(0o700).create(path) {
        Ok(()) => {}
        Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
        Err(_) => return Err(UNAVAILABLE.into()),
    }
    directory(home, path)?.ok_or_else(|| UNAVAILABLE.to_owned())
}

pub(crate) fn read(path: &Path, max: u64, private: bool) -> Result<Option<Vec<u8>>, String> {
    let Some(original) = regular(path)? else { return Ok(None); };
    let valid = |meta: &Metadata| same(meta, &original) && meta.is_file() && owned(meta)
        && meta.nlink() == 1 && !dataless(meta) && meta.len() <= max
        && (!private || meta.mode() & 0o077 == 0);
    if !valid(&original) { return Err(UNAVAILABLE.into()); }
    let file = OpenOptions::new().read(true).custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path).map_err(|_| UNAVAILABLE)?;
    if !valid(&file.metadata().map_err(|_| UNAVAILABLE)?) { return Err(UNAVAILABLE.into()); }
    let mut bytes = Vec::new();
    file.take(max + 1).read_to_end(&mut bytes).map_err(|_| UNAVAILABLE)?;
    let current = regular(path)?.ok_or(UNAVAILABLE)?;
    if !valid(&current) || bytes.len() as u64 != current.len() { return Err(UNAVAILABLE.into()); }
    Ok(Some(bytes))
}

/// Publish a fully written new file without replacing anything, including a dangling link.
pub(crate) fn publish(home: &Path, path: &Path, content: &[u8]) -> Result<(), String> {
    publish_checked(home, path, content, None, || true).map(|_| ())
}

fn matches_file(path: &Path, original: &Metadata, bytes: &[u8]) -> bool {
    regular(path).ok().flatten().is_some_and(|meta| same(&meta, original))
        && read(path, bytes.len() as u64, false).ok().flatten().as_deref() == Some(bytes)
}

/// Only replace the exact inspected version. A conflicting exchange is immediately
/// put back if our staged file is still at the destination.
pub(crate) fn publish_checked(
    home: &Path, path: &Path, content: &[u8], previous: Option<(&Metadata, &[u8])>,
    ready: impl Fn() -> bool,
) -> Result<File, String> {
    let parent = path.parent().ok_or(UNAVAILABLE)?;
    let original = directory(home, parent)?.ok_or(UNAVAILABLE)?;
    let handle = OpenOptions::new().read(true).custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
        .open(parent).map_err(|_| UNAVAILABLE)?;
    if !same(&handle.metadata().map_err(|_| UNAVAILABLE)?, &original) { return Err(UNAVAILABLE.into()); }
    let dir = handle.as_raw_fd();
    let name = path.file_name().and_then(|s| s.to_str()).ok_or(UNAVAILABLE)?;
    let final_name = CString::new(name).map_err(|_| UNAVAILABLE)?;
    let mut random = 0u128;
    // SAFETY: arc4random_buf fills exactly one initialized integer with random bytes.
    unsafe { libc::arc4random_buf((&mut random as *mut u128).cast(), 16); }
    let stage = CString::new(format!(".{name}.{random:x}.tmp")).map_err(|_| UNAVAILABLE)?;
    let options = libc::O_WRONLY | libc::O_CREAT | libc::O_CLOEXEC | libc::O_EXCL | libc::O_NOFOLLOW;
    // SAFETY: both descriptor and name stay valid throughout these calls.
    let fd = unsafe { libc::openat(dir, stage.as_ptr(), options, 0o600 as libc::c_int) };
    if fd < 0 { return Err(UNAVAILABLE.into()); }
    // SAFETY: the descriptor was just created and is owned solely by this File.
    let mut file = unsafe { File::from_raw_fd(fd) };
    let stage_path = parent.join(stage.to_str().map_err(|_| UNAVAILABLE)?);
    let ours = file.metadata().map_err(|_| UNAVAILABLE)?;
    let unchanged = || directory(home, parent).is_ok_and(|meta| meta.is_some_and(|m| same(&m, &original)))
        && regular(&stage_path).is_ok_and(|meta| meta.is_some_and(|m| same(&m, &ours)));
    let written = file.write_all(content).and_then(|_| file.sync_all()).is_ok();
    let before_matches = || previous.is_none_or(|(meta, bytes)| matches_file(path, meta, bytes));
    let flags = if previous.is_some() { libc::RENAME_SWAP } else { libc::RENAME_EXCL };
    let exchange = || unsafe { libc::renameatx_np(
        dir, stage.as_ptr(), dir, final_name.as_ptr(), flags,
    ) } == 0;
    if written && unchanged() && matches_file(&stage_path, &ours, content)
        && before_matches() && ready() && exchange() {
        if !same(&directory(home, parent)?.ok_or(UNAVAILABLE)?, &original)
            || !matches_file(path, &ours, content) {
            return Err(UNAVAILABLE.into());
        }
        if let Some((meta, bytes)) = previous {
            if !matches_file(&stage_path, meta, bytes) {
                if matches_file(path, &ours, content) && exchange() && unchanged() {
                    unsafe { libc::unlinkat(dir, stage.as_ptr(), 0); }
                }
                return Err(UNAVAILABLE.into());
            }
            if unsafe { libc::unlinkat(dir, stage.as_ptr(), 0) } != 0 { return Err(UNAVAILABLE.into()); }
        }
        return Ok(file);
    }
    if unchanged() { unsafe { libc::unlinkat(dir, stage.as_ptr(), 0); } }
    Err(UNAVAILABLE.into())
}
