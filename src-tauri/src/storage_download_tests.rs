use super::super::read_file;
use super::Downloads;
use std::cell::Cell;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        loop {
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!("todoball-download-{}-{id}", std::process::id()));
            match fs::create_dir(&path) {
                Ok(()) => return Self(path),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => panic!("could not create fixture: {e}"),
            }
        }
    }

    fn path(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }

    fn install_helper(&self) -> PathBuf {
        let path = self.path("test downloader");
        // Each process records its PID before waiting; a failed assertion must not leave it blocked.
        fs::write(&path, r#"#!/bin/sh
[ "$#" = 2 ] && [ "$1" = download ] || exit 2
echo "$$" >> "$2.pids"
n=0
while [ -e "$2.hold" ] && [ "$n" -lt 150 ]; do
    /bin/sleep 0.02
    n=$((n+1))
done
[ ! -e "$2.fail" ]
"#).unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        path
    }

    fn pids(&self, file: &str) -> Vec<u32> {
        let log = self.path(&format!("{file}.pids"));
        match fs::read_to_string(log) {
            Ok(text) => text.lines().map(|line| line.parse().unwrap()).collect(),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Vec::new(),
            Err(error) => panic!("could not read test helper log: {error}"),
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        fs::remove_dir_all(&self.0).unwrap();
    }
}

fn wait_for(description: &str, mut condition: impl FnMut() -> bool) {
    let start = Instant::now();
    while !condition() {
        assert!(start.elapsed() < Duration::from_secs(5), "timed out waiting for {description}");
        thread::sleep(Duration::from_millis(10));
    }
}

// A zombie still has a process table entry. Observing with ps cannot reap it for the app.
fn pid_has_gone(pid: u32) -> bool {
    let ps = Command::new("/bin/ps").args(["-p", &pid.to_string(), "-o", "state="]).output().unwrap();
    match ps.status.code() {
        Some(0) => false,
        Some(1) if ps.stdout.is_empty() && ps.stderr.is_empty() => true,
        _ => panic!("could not query helper PID: {ps:?}"),
    }
}

fn read_placeholder(downloads: &Downloads, path: &Path, helper: &Path) {
    assert_eq!(
        read_file(path, |target| downloads.request(target, helper)),
        Err("file_not_ready".to_owned())
    );
}

#[test]
fn missing_inbox_skips_downloads_and_a_late_file_is_read_directly() {
    let fixture = Fixture::new();
    let target = fixture.path("inbox.txt");
    let requests = Cell::new(0);
    let count = |_: &Path| requests.set(requests.get() + 1);
    for _ in 0..3 {
        assert_eq!(read_file(&target, count), Ok(None));
    }
    // An existing non-file marker used to mean "not ready", but cannot be downloaded.
    let marker = fixture.path(".inbox.txt.icloud");
    fs::create_dir(&marker).unwrap();
    assert_eq!(read_file(&target, count), Err("file_not_ready".to_owned()));
    fs::remove_dir(marker).unwrap();
    fs::write(&target, "synthetic inbox line\n").unwrap();
    assert_eq!(read_file(&target, count), Ok(Some("synthetic inbox line\n".to_owned())));
    assert_eq!(requests.get(), 0);
}

#[test]
fn concurrent_reads_share_one_helper_per_path_and_both_exit_statuses_are_reaped() {
    let fixture = Fixture::new();
    let downloads = Downloads::default();
    let helper = fixture.install_helper();
    let first = fixture.path("inbox.txt");
    let second = fixture.path("todos.json");
    for file in [".inbox.txt.icloud", ".todos.json.icloud", "inbox.txt.hold", "todos.json.hold", "todos.json.fail"] {
        fs::write(fixture.path(file), "").unwrap();
    }
    thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| read_placeholder(&downloads, &first, &helper));
        }
        scope.spawn(|| read_placeholder(&downloads, &second, &helper));
    });
    wait_for("both independent helpers to start", || {
        !fixture.pids("inbox.txt").is_empty() && !fixture.pids("todos.json").is_empty()
    });
    // Reads have returned while both helpers are still blocked.
    let first_pid = fixture.pids("inbox.txt")[0];
    let second_pid = fixture.pids("todos.json")[0];
    assert_ne!(first_pid, second_pid);
    assert!(!pid_has_gone(first_pid) && !pid_has_gone(second_pid));
    fs::remove_file(fixture.path("inbox.txt.hold")).unwrap();
    fs::remove_file(fixture.path("todos.json.hold")).unwrap();
    // No further read requests here: the background owner must reap both on its own.
    wait_for("successful and unsuccessful children to be reaped", || {
        pid_has_gone(first_pid) && pid_has_gone(second_pid)
    });
    wait_for("completed requests to be released", || downloads.active.lock().unwrap().is_empty());
    assert_eq!(fixture.pids("inbox.txt"), [first_pid]);
    assert_eq!(fixture.pids("todos.json"), [second_pid]);

    fs::remove_file(fixture.path("todos.json.fail")).unwrap();
    read_placeholder(&downloads, &second, &helper);
    wait_for("retry after nonzero exit", || fixture.pids("todos.json").len() == 2);
    wait_for("retry child to be reaped", || pid_has_gone(fixture.pids("todos.json")[1]));
}

#[test]
fn spawn_failure_releases_the_path_for_retry() {
    let fixture = Fixture::new();
    let downloads = Downloads::default();
    let target = fixture.path("inbox.txt");
    fs::write(fixture.path(".inbox.txt.icloud"), "").unwrap();
    read_placeholder(&downloads, &target, &fixture.path("test downloader"));
    wait_for("failed spawn to release its request", || downloads.active.lock().unwrap().is_empty());
    let helper = fixture.install_helper();
    read_placeholder(&downloads, &target, &helper);
    wait_for("retry with the available executable", || fixture.pids("inbox.txt").len() == 1);
    wait_for("retry child to be reaped", || pid_has_gone(fixture.pids("inbox.txt")[0]));
    fs::write(&target, "ready").unwrap();
    assert_eq!(read_file(&target, |_| panic!("ready file requested a download")), Ok(Some("ready".to_owned())));
}
