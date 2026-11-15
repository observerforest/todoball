//! Real Win32 file operations on owned temporary files; never run/kill a process.
use super::*;
use std::{fs, path::PathBuf, time::Instant};
use windows_sys::Win32::Storage::FileSystem::GetShortPathNameW;

struct Fixture { root: PathBuf }
impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("TodoBall 路径测试 {}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join(r"mcp\bin\win-x64")).unwrap();
        fs::write(root.join(r"mcp\bin\win-x64\todoball-mcp.exe"), b"synthetic executable fixture").unwrap();
        Self { root }
    }
    fn paths(&self) -> Paths { self.at(self.root.to_str().unwrap()) }
    fn at(&self, root: &str) -> Paths {
        Paths::parse(root, &format!(r"{root}\mcp\bin\win-x64\.todoball-mcp-install-0123456789abcdef0123456789abcdef.bak")).unwrap()
    }
}
impl Drop for Fixture { fn drop(&mut self) { fs::remove_dir_all(&self.root).unwrap(); } }

#[test]
fn unicode_and_short_names_resolve_to_one_file_and_park_without_self_locking() {
    let fixture = Fixture::new();
    let mut buffer = vec![0u16; 32_768];
    let size = unsafe { GetShortPathNameW(wide(fixture.root.to_str().unwrap()).as_ptr(), buffer.as_mut_ptr(), buffer.len() as u32) };
    assert!(size > 0 && (size as usize) < buffer.len(), "GetShortPathNameW: {}", unsafe { GetLastError() });
    let alias = String::from_utf16(&buffer[..size as usize]).unwrap();
    let paths = fixture.at(&alias);
    let binding = Binding::inspect(&paths).unwrap().unwrap();
    assert_eq!(binding.resolve_image(&fixture.paths().target).unwrap(), binding.paths.target);
    assert_eq!(binding.resolve_image(&paths.target).unwrap(), binding.paths.target);
    // The legacy park compared these strings directly and refused 8.3 aliases.
    let aliased = !policy::same_path(&paths.target, &binding.paths.target);
    println!("Windows fixture: short-alias={aliased}; canonical file identity verified");
    binding.park(Instant::now()).unwrap();
    binding.verify_parked().unwrap();
    assert_eq!(fs::read(&binding.paths.backup).unwrap(), b"synthetic executable fixture");
    assert!(!std::path::Path::new(&paths.target).exists());
}

#[test]
fn changed_target_is_rejected_before_termination_or_park() {
    let fixture = Fixture::new();
    let binding = Binding::inspect(&fixture.paths()).unwrap().unwrap();
    fs::rename(&binding.paths.target, fixture.root.join("old-fixture.exe")).unwrap();
    fs::write(&binding.paths.target, b"different file identity").unwrap();
    assert_eq!(binding.verify_target("terminate"), Err(Error::Identity));
    assert_eq!(binding.park(Instant::now()), Err(Error::Identity));
    assert!(!std::path::Path::new(&binding.paths.backup).exists());
}

#[test]
fn exclusive_park_and_backup_verification_fail_closed() {
    let fixture = Fixture::new();
    let binding = Binding::inspect(&fixture.paths()).unwrap().unwrap();
    let held = fs::File::open(&binding.paths.target).unwrap();
    assert_eq!(binding.park(Instant::now()), Err(Error::Rename));
    drop(held);
    binding.park(Instant::now()).unwrap();
    fs::rename(&binding.paths.backup, fixture.root.join("retained-fixture.exe")).unwrap();
    fs::write(&binding.paths.backup, b"wrong backup identity").unwrap();
    assert_eq!(binding.verify_parked(), Err(Error::Verification));
}

#[test]
fn only_final_directory_and_file_types_are_required() {
    let fixture = Fixture::new();
    let paths = fixture.paths();
    fs::remove_file(&paths.target).unwrap();
    assert!(Binding::inspect(&paths).unwrap().is_none());
    fs::create_dir(&paths.target).unwrap();
    assert!(matches!(Binding::inspect(&paths), Err(Error::PathUnsafe)));
}

#[test]
fn retargeted_original_directory_cannot_stop_or_park_either_installation() {
    let original = Fixture::new();
    let other = Fixture::new();
    let mut binding = Binding::inspect(&original.paths()).unwrap().unwrap();
    // Mandatory exercise of the exact ID-mismatch branch, even on hosts that
    // cannot create symlinks. Both destinations are ordinary, valid leaf dirs.
    binding.original_directory = other.paths().target.rsplit_once('\\').unwrap().0.into();
    assert_eq!(binding.verify_target("terminate"), Err(Error::Identity));
    assert_eq!(binding.park(Instant::now()), Err(Error::Identity));
    for fixture in [&original, &other] {
        assert_eq!(fs::read(&fixture.paths().target).unwrap(), b"synthetic executable fixture");
        assert!(!std::path::Path::new(&fixture.paths().backup).exists());
    }
}

#[test]
fn ancestor_symlink_retarget_is_detected_after_inspection_when_supported() {
    let original = Fixture::new();
    let other = Fixture::new();
    let alias = original.root.join("Parent alias");
    if let Err(error) = std::os::windows::fs::symlink_dir(&original.root, &alias) {
        if matches!(error.raw_os_error(), Some(5 | 1314)) {
            eprintln!("SKIP physical symlink retarget: unavailable without privilege; mandatory directory-ID mismatch case still runs");
            return;
        }
        panic!("fixture symlink creation failed: {error}");
    }
    let binding = Binding::inspect(&original.at(alias.to_str().unwrap())).unwrap().unwrap();
    fs::remove_dir(&alias).unwrap();
    std::os::windows::fs::symlink_dir(&other.root, &alias).unwrap();
    assert_eq!(binding.verify_target("terminate"), Err(Error::Identity));
    assert_eq!(binding.park(Instant::now()), Err(Error::Identity));
    for fixture in [&original, &other] {
        assert_eq!(fs::read(&fixture.paths().target).unwrap(), b"synthetic executable fixture");
        assert!(!std::path::Path::new(&fixture.paths().backup).exists());
    }
    fs::remove_dir(&alias).unwrap();
}
