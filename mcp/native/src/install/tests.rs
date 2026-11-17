use super::*;
use std::cell::Cell;

const ROOT: &str = r"C:\Users\测试 用户\TodoBall";
fn paths() -> Paths { Paths { root: ROOT.into(), target: format!(r"{ROOT}\mcp\bin\win-x64\{EXECUTABLE}"), backup: format!(r"{ROOT}\mcp\bin\win-x64\{BACKUP_PREFIX}0123456789abcdef0123456789abcdef.bak") } }
fn owner() -> Owner { Owner { sid: vec![1, 2, 3], session: 3 } }
struct Fake { processes: Vec<(String, Owner)>, events: Vec<String>, clock: Cell<Duration>, present: bool, unsafe_path: bool, fail_rename: bool, fail_wait: bool, blocked: Option<usize>, stale_owner: bool, owner_reads: usize, timeout_after_snapshot: bool, resolved: Option<Paths>, parked_path: Option<String>, naturally_exited: Option<usize> }
impl Fake { fn new() -> Self { Self { processes: vec![(paths().target, owner())], events: vec![], clock: Cell::new(Duration::ZERO), present: true, unsafe_path: false, fail_rename: false, fail_wait: false, blocked: None, stale_owner: false, owner_reads: 0, timeout_after_snapshot: false, resolved: None, parked_path: None, naturally_exited: None } } }
impl Backend for Fake {
    type Process = usize;
    fn elapsed(&self) -> Duration { self.clock.get() }
    fn validate_paths(&mut self, paths: &Paths) -> Result<Option<Paths>, Error> { self.events.push("validate".into()); if self.unsafe_path { Err(Error::PathUnsafe) } else { Ok(self.present.then(|| self.resolved.clone().unwrap_or_else(|| paths.clone()))) } }
    fn current_owner(&mut self) -> Result<Owner, Error> { Ok(owner()) }
    fn snapshot(&mut self) -> Result<Vec<usize>, Error> { self.events.push("snapshot".into()); if self.timeout_after_snapshot { self.clock.set(TIME_LIMIT); } Ok((0..self.processes.len()).collect()) }
    fn image(&mut self, process: &usize) -> Result<String, Error> { if self.blocked == Some(*process) { return Err(Error::ProcessUnavailable); } Ok(self.processes[*process].0.clone()) }
    fn owner(&mut self, process: &usize) -> Result<Owner, Error> {
        let mut identity = self.processes[*process].1.clone();
        self.owner_reads += 1;
        if self.stale_owner && self.owner_reads > 1 { identity.session = 99; }
        Ok(identity)
    }
    fn is_self(&self, _: &usize) -> bool { false }
    fn exited(&mut self, process: &usize) -> Result<bool, Error> { self.events.push(format!("exit-check:{process}")); Ok(false) }
    fn parent_names(&mut self, processes: &[usize]) -> Vec<Option<String>> { self.events.push("parents".into()); processes.iter().map(|process| (*process == 0).then(|| "WorkBuddy.exe".into())).collect() }
    fn terminate(&mut self, process: &usize) -> Result<Termination, Error> { self.events.push(format!("terminate:{process}")); Ok(if self.naturally_exited == Some(*process) { Termination::AlreadyExited } else { Termination::Requested }) }
    fn wait(&mut self, process: &usize, remaining: Duration) -> Result<(), Error> { assert!(remaining <= TIME_LIMIT); self.events.push(format!("wait:{process}")); if self.fail_wait { self.clock.set(TIME_LIMIT); Err(Error::Deadline) } else { Ok(()) } }
    fn park(&mut self, paths: &Paths) -> Result<(), Error> { self.parked_path = Some(paths.target.clone()); self.events.push("park".into()); if self.fail_rename { Err(Error::Rename) } else { Ok(()) } }
    fn verify_parked(&mut self, _: &Paths) -> Result<(), Error> { self.events.push("verify".into()); Ok(()) }
}

#[test]
fn accepts_only_absolute_drive_paths_and_exact_same_directory_random_backup() {
    let plan = paths(); assert!(Paths::parse(ROOT, &plan.backup).is_ok());
    for root in [r"C:\", "relative", r"\\host\share\TodoBall", r"\\?\C:\TodoBall", r"C:\Foo\..\TodoBall", r"C:\Foo.\TodoBall", r"C:\Foo \TodoBall", r"C:\Foo:bar", r"C:\Foo\\TodoBall"] { assert!(Paths::parse(root, &plan.backup).is_err(), "{root}"); }
    for backup in [format!(r"{ROOT}\other.bak"), format!(r"{ROOT}\mcp\bin\win-x64\{BACKUP_PREFIX}short.bak"), format!(r"{ROOT}\mcp\bin\win-x64\{BACKUP_PREFIX}0123456789abcdef0123456789abcdef.exe"), format!(r"{ROOT}\mcp\bin\win-x64\{BACKUP_PREFIX}0123456789abcdef0123456789abcdef.bak:stream")] { assert!(Paths::parse(ROOT, &backup).is_err()); }
}
#[test]
fn one_snapshot_stops_only_exact_path_same_owner_processes_then_parks() {
    let mut fake = Fake::new(); fake.processes.push((format!(r"C:\Another\{EXECUTABLE}"), owner())); fake.processes.push((paths().target, owner()));
    assert_eq!(prepare(&mut fake, &paths()), Ok(Outcome::Prepared(vec![Some("WorkBuddy.exe".into()), None])));
    assert_eq!(fake.events.iter().filter(|event| *event == "snapshot").count(), 1);
    assert!(fake.events.contains(&"terminate:0".into())); assert!(fake.events.contains(&"terminate:2".into())); assert!(!fake.events.contains(&"terminate:1".into()));
    assert!(fake.events.iter().position(|event| event == "park") > fake.events.iter().position(|event| event == "wait:2"));
    assert_eq!(fake.events.last().map(String::as_str), Some("verify"));
}
#[test]
fn mismatched_owner_or_unqueryable_candidate_fails_before_any_termination() {
    for scenario in [0, 1, 2] { let mut fake = Fake::new(); let mut other = owner(); if scenario == 1 { other.sid.push(4); } else { other.session += 1; } fake.processes.push((paths().target, other)); if scenario == 2 { fake.blocked = Some(1); }
        assert!(prepare(&mut fake, &paths()).is_err()); assert!(!fake.events.iter().any(|event| event.starts_with("terminate") || event == "park")); }
}
#[test]
fn identity_is_rechecked_on_the_same_handle_before_termination() {
    let mut fake = Fake::new(); fake.stale_owner = true;
    assert_eq!(prepare(&mut fake, &paths()), Err(Error::Identity)); assert!(!fake.events.iter().any(|event| event.starts_with("terminate")));
}
#[test]
fn a_shared_deadline_and_rename_failure_never_retry_or_claim_success() {
    for timeout in [false, true] { let mut fake = Fake::new(); fake.fail_rename = !timeout; fake.fail_wait = timeout;
        assert_eq!(prepare(&mut fake, &paths()), Err(if timeout { Error::Deadline } else { Error::Rename }));
        assert_eq!(fake.events.iter().filter(|event| event.starts_with("terminate")).count(), 1);
        assert!(!fake.events.contains(&"verify".into())); }
    let mut fake = Fake::new(); fake.timeout_after_snapshot = true; assert_eq!(prepare(&mut fake, &paths()), Err(Error::Deadline)); assert!(!fake.events.iter().any(|event| event.starts_with("terminate")));
    let mut fake = Fake::new(); fake.clock.set(TIME_LIMIT); assert_eq!(prepare(&mut fake, &paths()), Err(Error::Deadline)); assert!(fake.events.is_empty());
}
#[test]
fn fresh_install_is_a_safe_noop_and_unsafe_paths_never_enumerate_processes() {
    let mut fake = Fake::new(); fake.present = false; assert_eq!(prepare(&mut fake, &paths()), Ok(Outcome::NotInstalled)); assert_eq!(fake.events, ["validate"]);
    let mut fake = Fake::new(); fake.unsafe_path = true; assert_eq!(prepare(&mut fake, &paths()), Err(Error::PathUnsafe)); assert_eq!(fake.events, ["validate"]);
}

#[test]
fn resolved_installation_paths_drive_process_matching_and_parking() {
    let mut fake = Fake::new();
    let canonical_root = r"D:\Redirected User\TodoBall";
    let canonical = Paths::parse(canonical_root, &format!(r"{canonical_root}\mcp\bin\win-x64\{BACKUP_PREFIX}0123456789abcdef0123456789abcdef.bak")).unwrap();
    fake.processes = vec![(canonical.target.clone(), owner()), (format!(r"D:\Other App\{EXECUTABLE}"), owner())];
    fake.resolved = Some(canonical.clone());
    assert_eq!(prepare(&mut fake, &paths()), Ok(Outcome::Prepared(vec![Some("WorkBuddy.exe".into())])));
    assert!(fake.events.contains(&"terminate:0".into()), "resolved target must be stopped before park");
    assert!(!fake.events.contains(&"terminate:1".into()));
    assert_eq!(fake.parked_path, Some(canonical.target));
}

#[test]
fn only_actual_termination_followed_by_successful_wait_is_reported() {
    let mut fake = Fake::new(); fake.naturally_exited = Some(0);
    assert_eq!(prepare(&mut fake, &paths()), Ok(Outcome::Prepared(vec![])));
    let mut fake = Fake::new(); fake.fail_wait = true;
    assert_eq!(prepare(&mut fake, &paths()), Err(Error::Deadline));
    let mut fake = Fake::new(); fake.processes.clear();
    assert_eq!(prepare(&mut fake, &paths()), Ok(Outcome::Prepared(vec![])));
    assert!(!fake.events.iter().any(|value| value.starts_with("terminate:")));
}
