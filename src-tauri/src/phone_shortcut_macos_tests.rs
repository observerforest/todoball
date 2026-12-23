use super::*;
use super::super::{install_icloud_pair, install_pair, tests::{temporary, WORKFLOWS}};
use std::{fs, os::unix::fs::{symlink, MetadataExt}, path::PathBuf};

const OLD: Pair<'static> = [
    ("TodoBall速记.shortcut", b"old capture"),
    ("TodoBall速记提醒.shortcut", b"old reminder"),
];

struct Fixture {
    home: PathBuf,
    dir: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let home = temporary();
        let dir = home.join("Library/Mobile Documents/iCloud~is~workflow~my~workflows/Documents/TodoBall");
        fs::create_dir_all(&dir).unwrap();
        Self { home, dir }
    }

    fn path(&self, index: usize) -> PathBuf { self.dir.join(WORKFLOWS[index].0) }

    fn write_old_pair(&self) {
        for (name, bytes) in OLD {
            fs::write(self.dir.join(name), bytes).unwrap();
        }
    }

    fn install(&self) -> InstallResult { install(&Folder::open(&self.dir)?, &WORKFLOWS, &OLD) }

    fn verify_pair(&self, expected: &Pair<'_>) {
        assert_eq!(fs::read_dir(&self.dir).unwrap().count(), 2);
        for (name, bytes) in expected {
            assert_eq!(fs::read(self.dir.join(name)).unwrap(), *bytes);
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) { fs::remove_dir_all(&self.home).unwrap(); }
}

#[test]
fn coordinate_updates_only_for_matching_older_installers() {
    for mask in 0..4 {
        let fixture = Fixture::new();
        for (index, (_, bytes)) in OLD.iter().enumerate() {
            if mask & (1 << index) != 0 {
                fs::write(fixture.path(index), bytes).unwrap();
            }
        }
        assert_eq!(fixture.install(), Ok(mask != 0));
        fixture.verify_pair(&WORKFLOWS);
        assert_eq!(fixture.install(), Ok(false));
        fixture.verify_pair(&WORKFLOWS);
    }
}

#[test]
fn equal_to_current_release_never_rewrites_or_reports_an_update() {
    let fixture = Fixture::new();
    fixture.write_old_pair();
    let before = fs::metadata(fixture.path(0)).unwrap().ino();
    assert_eq!(install(&Folder::open(&fixture.dir).unwrap(), &OLD, &OLD), Ok(false));
    assert_eq!(fs::metadata(fixture.path(0)).unwrap().ino(), before);
    fixture.verify_pair(&OLD);
}

#[test]
fn only_an_exact_match_under_the_same_localized_name_is_eligible() {
    let releases: &[(&str, &[u8])] = &[
        OLD[0], OLD[1], ("TodoBall Reminder.shortcut", b"english reminder"),
    ];
    for foreign in [OLD[0].1, b"english reminder", b"old remindeR", b"test only", b""] {
        let fixture = Fixture::new();
        fs::write(fixture.path(0), OLD[0].1).unwrap();
        fs::write(fixture.path(1), foreign).unwrap();
        assert_eq!(install(&Folder::open(&fixture.dir).unwrap(), &WORKFLOWS, releases).unwrap_err(), CONFLICT);
        fixture.verify_pair(&[OLD[0], (OLD[1].0, foreign)]);
    }
}

#[test]
fn check_the_exact_cloud_root_and_keep_exports_create_only() {
    let fixture = Fixture::new();
    let downloads = fixture.home.join("Downloads/TodoBall");
    fs::create_dir(downloads.parent().unwrap()).unwrap();
    assert_eq!(install_icloud_pair(&fixture.home, &downloads, &WORKFLOWS).unwrap_err(), CONFLICT);
    assert!(!downloads.exists());
    assert_eq!(install_icloud_pair(&fixture.home, &fixture.dir, &WORKFLOWS).unwrap(),
        (fixture.path(0), false));
    assert_eq!(install_pair(&downloads, &OLD).unwrap(), downloads.join(OLD[0].0));
    assert_eq!(install_pair(&downloads, &WORKFLOWS).unwrap_err(), CONFLICT);
    for (name, old) in OLD {
        assert_eq!(fs::read(downloads.join(name)).unwrap(), old);
    }
}

#[test]
fn reject_a_link_anywhere_in_the_cloud_directory_path() {
    for leaf in [false, true] {
        let fixture = Fixture::new();
        fixture.write_old_pair();
        let path = if leaf { fixture.dir.clone() } else { fixture.home.join("Library") };
        let target = fixture.home.join("other");
        fs::rename(&path, &target).unwrap();
        symlink(&target, &path).unwrap();
        assert_eq!(install_icloud_pair(&fixture.home, &fixture.dir, &WORKFLOWS).unwrap_err(), CONFLICT);
        fixture.verify_pair(&OLD);
    }
}

#[test]
fn an_unavailable_coordinator_cannot_fall_back_to_an_uncoordinated_update() {
    let fixture = Fixture::new();
    fixture.write_old_pair();
    let folder = Folder::open(&fixture.dir).unwrap();
    let result = install_with(&folder, &WORKFLOWS, &OLD, |_, _| Err(FAILED));
    assert_eq!(result.unwrap_err(), FAILED);
    fixture.verify_pair(&OLD);
}

#[test]
fn coordination_rechecks_the_original_inode_even_when_contents_match() {
    let fixture = Fixture::new();
    fixture.write_old_pair();
    let folder = Folder::open(&fixture.dir).unwrap();
    let result = install_with(&folder, &WORKFLOWS, &OLD, |path, run| {
        fs::remove_file(path).unwrap();
        fs::write(path, OLD[0].1).unwrap();
        run()
    });
    assert_eq!(result.unwrap_err(), CONFLICT);
    fixture.verify_pair(&OLD);
}

#[test]
fn never_report_success_if_a_second_update_fails() {
    let fixture = Fixture::new();
    fixture.write_old_pair();
    let folder = Folder::open(&fixture.dir).unwrap();
    let result = install_with(&folder, &WORKFLOWS, &OLD, |path, run| {
        if path == fixture.path(1) { return Err(FAILED); }
        run()
    });
    assert_eq!(result.unwrap_err(), "shortcut_prepare_failed:updated");
    fixture.verify_pair(&[WORKFLOWS[0], OLD[1]]);
    assert_eq!(fixture.install(), Ok(true));
    fixture.verify_pair(&WORKFLOWS);
}

#[test]
fn report_a_completed_update_even_when_retry_only_creates_the_missing_file() {
    let fixture = Fixture::new();
    fs::write(fixture.path(0), OLD[0].1).unwrap();
    let folder = Folder::open(&fixture.dir).unwrap();
    let result = install_with(&folder, &WORKFLOWS, &OLD, |_, run| {
        run()?;
        fs::write(fixture.path(1), b"concurrent edit").unwrap();
        Ok(())
    });
    fixture.verify_pair(&[WORKFLOWS[0], (WORKFLOWS[1].0, b"concurrent edit")]);
    fs::remove_file(fixture.path(1)).unwrap();
    assert_eq!(fixture.install(), Ok(false));
    fixture.verify_pair(&WORKFLOWS);
    assert_eq!(result.unwrap_err(), "shortcut_exists:updated");
}

#[test]
fn retain_the_update_notice_if_final_pair_verification_fails() {
    let fixture = Fixture::new();
    fs::write(fixture.path(0), OLD[0].1).unwrap();
    fs::write(fixture.path(1), WORKFLOWS[1].1).unwrap();
    let folder = Folder::open(&fixture.dir).unwrap();
    let result = install_with(&folder, &WORKFLOWS, &OLD, |_, run| {
        run()?;
        fs::write(fixture.path(1), b"concurrent edit").unwrap();
        Ok(())
    });
    fixture.verify_pair(&[WORKFLOWS[0], (WORKFLOWS[1].0, b"concurrent edit")]);
    assert_eq!(result.unwrap_err(), "shortcut_exists:updated");
}

#[test]
fn restore_a_concurrent_edit_displaced_by_the_atomic_swap() {
    let fixture = Fixture::new();
    fixture.write_old_pair();
    let folder = Folder::open(&fixture.dir).unwrap();
    let (name, current) = WORKFLOWS[0];
    let original = folder.inspect(name, &[OLD[0].1]).unwrap().unwrap();
    let (temp, staged) = folder.stage(current).unwrap();
    fs::write(fixture.path(0), b"concurrent edit").unwrap();
    folder.rename(&temp, name, RENAME_SWAP).unwrap();
    assert_eq!(finish_swap(&folder, name, current, &temp, &staged, &original), Err(CONFLICT));
    folder.discard(&temp, &staged, current).unwrap();
    fixture.verify_pair(&[(name, b"concurrent edit"), OLD[1]]);
}

#[test]
fn never_clean_up_a_foreign_file_that_appeared_under_the_temp_name() {
    let fixture = Fixture::new();
    let folder = Folder::open(&fixture.dir).unwrap();
    let (temp, staged) = folder.stage(WORKFLOWS[0].1).unwrap();
    let path = fixture.dir.join(&temp);
    fs::remove_file(&path).unwrap();
    fs::write(&path, WORKFLOWS[0].1).unwrap();
    assert_eq!(folder.discard(&temp, &staged, WORKFLOWS[0].1), Err(CONFLICT));
    assert_eq!(fs::read(path).unwrap(), WORKFLOWS[0].1);
}

#[test]
fn a_folder_replaced_after_preflight_does_not_receive_writes() {
    let fixture = Fixture::new();
    fixture.write_old_pair();
    let folder = Folder::open(&fixture.dir).unwrap();
    let moved = fixture.home.join("moved");
    let result = install_with(&folder, &WORKFLOWS, &OLD, |_, run| {
        fs::rename(&fixture.dir, &moved).unwrap();
        fs::create_dir(&fixture.dir).unwrap();
        run()
    });
    assert_eq!(result.unwrap_err(), CONFLICT);
    assert_eq!(fs::read_dir(&fixture.dir).unwrap().count(), 0);
    assert_eq!(fs::read_dir(&moved).unwrap().count(), 2);
    for (name, bytes) in OLD {
        assert_eq!(fs::read(moved.join(name)).unwrap(), bytes);
    }
}

#[test]
fn a_cloud_marker_that_appears_after_preflight_blocks_exchange() {
    let fixture = Fixture::new();
    fixture.write_old_pair();
    let folder = Folder::open(&fixture.dir).unwrap();
    let marker = fixture.dir.join(format!(".{}.icloud", OLD[0].0));
    let result = install_with(&folder, &WORKFLOWS, &OLD, |_, run| {
        fs::write(&marker, b"offline").unwrap();
        run()
    });
    assert_eq!(result.unwrap_err(), CONFLICT);
    assert_eq!(fs::read(&marker).unwrap(), b"offline");
    fs::remove_file(marker).unwrap();
    fixture.verify_pair(&OLD);
}

#[test]
fn a_second_writer_after_exchange_must_not_lose_either_edit() {
    let fixture = Fixture::new();
    fixture.write_old_pair();
    let folder = Folder::open(&fixture.dir).unwrap();
    let (name, current) = WORKFLOWS[0];
    let original = folder.inspect(name, &[OLD[0].1]).unwrap().unwrap();
    let (temp, staged) = folder.stage(current).unwrap();
    fs::write(fixture.path(0), b"first edit").unwrap();
    folder.rename(&temp, name, RENAME_SWAP).unwrap();
    fs::write(fixture.path(0), b"second edit").unwrap();
    assert_eq!(finish_swap(&folder, name, current, &temp, &staged, &original), Err(CONFLICT));
    assert_eq!(folder.discard(&temp, &staged, current), Err(CONFLICT));
    assert_eq!(fs::read(fixture.path(0)).unwrap(), b"second edit");
    assert_eq!(fs::read(fixture.dir.join(temp)).unwrap(), b"first edit");
}

#[test]
fn differing_case_does_not_authorize_an_exchange_on_a_case_insensitive_volume() {
    let fixture = Fixture::new();
    let other = fixture.dir.join("todoball速记.shortcut");
    fs::write(&other, OLD[0].1).unwrap();
    if fixture.path(0).exists() {
        assert_eq!(fixture.install().unwrap_err(), CONFLICT);
    } else {
        assert_eq!(fixture.install(), Ok(false));
    }
    assert_eq!(fs::read(other).unwrap(), OLD[0].1);
}
