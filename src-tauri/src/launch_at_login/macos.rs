use super::{launchctl, Check, Observed, Registration, Status};
use std::{
    ffi::{CStr, OsStr},
    fs::{File, OpenOptions},
    mem::MaybeUninit,
    os::unix::{ffi::OsStrExt, fs::{MetadataExt, OpenOptionsExt}},
    path::{Path, PathBuf},
    ptr,
};

#[path = "agent_files.rs"]
mod agent_files;
use agent_files::Directory;

#[cfg(test)]
#[path = "macos_tests.rs"]
mod tests;

const EXE: &str = "/Applications/TodoBall.app/Contents/MacOS/todoball";
const PLIST: &CStr = c"com.threavity.todoball.plist";
const CONTENT: &[u8] = br#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key><string>com.threavity.todoball</string>
    <key>ProgramArguments</key>
    <array>
        <string>/Applications/TodoBall.app/Contents/MacOS/todoball</string>
        <string>--launch-at-login</string>
    </array>
    <key>RunAtLoad</key><true/>
</dict>
</plist>
"#;

struct Agents {
    home: PathBuf,
    uid: u32,
}

impl Agents {
    fn current() -> Check<Self> {
        let uid = unsafe { libc::getuid() };
        if uid == 0 || uid != unsafe { libc::geteuid() } { return Err(Status::Unavailable); }

        // Resolve the account directly. The inherited HOME can name an unrelated directory.
        let mut buffer = [0u8; 16 * 1024];
        let mut account = MaybeUninit::uninit();
        let mut found = ptr::null_mut();
        let rc = unsafe {
            libc::getpwuid_r(uid, account.as_mut_ptr(), buffer.as_mut_ptr().cast(),
                             buffer.len(), &mut found)
        };
        if rc != 0 || found.is_null() { return Err(Status::Unavailable); }
        // SAFETY: getpwuid_r filled the record and its strings live in buffer.
        let account = unsafe { account.assume_init() };
        if account.pw_uid != uid || account.pw_dir.is_null() { return Err(Status::Unavailable); }
        let home = unsafe { CStr::from_ptr(account.pw_dir) }.to_bytes();
        let home = PathBuf::from(OsStr::from_bytes(home));
        if !home.is_absolute() || home.parent().is_none() { return Err(Status::Unavailable); }
        Ok(Self { home, uid })
    }

    fn directory(&self, create: bool) -> Check<Option<Directory>> {
        Directory::open(&self.home, self.uid)?.ok_or(Status::Unavailable)?;
        let library = Directory::open(&self.home.join("Library"), self.uid)?
            .ok_or(Status::Unavailable)?;
        let path = self.home.join("Library/LaunchAgents");
        match Directory::open(&path, self.uid)? {
            None if create => {
                library.create_agents_dir()?;
                Directory::open(&path, self.uid)?.map(Some).ok_or(Status::Conflict)
            }
            folder => Ok(folder),
        }
    }

    fn registered(&self) -> Check<bool> {
        match self.directory(false)? {
            None => Ok(false),
            Some(folder) => Ok(folder.inspect(PLIST, CONTENT)?.is_some()),
        }
    }

    fn change(&self, enabled: bool) -> Check<()> {
        let folder = self.directory(enabled)?.ok_or(Status::Conflict)?;
        if enabled { folder.install(PLIST, CONTENT) }
        else { folder.remove(PLIST, CONTENT) }
    }
}

fn installed(exe: &Path) -> Check<File> {
    if exe.as_os_str() != EXE { return Err(Status::Move); }
    OpenOptions::new().read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(exe).map_err(|_| Status::Conflict)
}

fn check_bundle(exe: &Path, uid: u32, original: &File) -> Check<()> {
    // Only accept an unaliased, executable bundle owned by the user or root.
    let pinned = original.metadata().map_err(|_| Status::Unavailable)?;
    for path in exe.ancestors().take(4) {
        let file = OpenOptions::new().read(true)
            .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
            .open(path).map_err(|_| Status::Conflict)?;
        let meta = file.metadata().map_err(|_| Status::Unavailable)?;
        let valid = if path == exe {
            meta.is_file() && meta.nlink() == 1 && meta.mode() & 0o111 != 0
                && (meta.dev(), meta.ino()) == (pinned.dev(), pinned.ino())
        } else { meta.is_dir() };
        if !valid || !agent_files::at_path(&file, path) || meta.mode() & 0o022 != 0
            || (meta.uid() != 0 && meta.uid() != uid) {
            return Err(Status::Conflict);
        }
    }
    Ok(())
}

pub(super) struct LaunchAgent {
    agents: Agents,
    executable: File,
}

impl LaunchAgent {
    pub(super) fn current() -> Check<Self> {
        let exe = std::env::current_exe().map_err(|_| Status::Unavailable)?;
        Ok(Self { executable: installed(&exe)?, agents: Agents::current()? })
    }
}

impl Registration for LaunchAgent {
    fn read(&self) -> Check<Observed> {
        check_bundle(Path::new(EXE), self.agents.uid, &self.executable)?;
        Ok(Observed {
            registered: self.agents.registered()?,
            blocked: launchctl::blocked(self.agents.uid)?,
        })
    }

    fn change(&mut self, enabled: bool) -> Check<()> {
        check_bundle(Path::new(EXE), self.agents.uid, &self.executable)?;
        self.agents.change(enabled)
    }
}
