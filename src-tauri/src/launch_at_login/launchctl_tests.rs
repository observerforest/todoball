use super::*;

#[test]
fn only_a_complete_unambiguous_override_list_is_usable() {
    let response = |line: &str| format!("disabled services = {{\n{line}\n}}\n");
    for (line, blocked) in [
        ("", false),
        (r#""com.threavity.todoball.extra" => disabled"#, false),
        (r#""com.threavity.todoball" => disabled"#, true),
        (r#""com.threavity.todoball" => enabled"#, false),
        (r#""com.threavity.todoball" => true"#, true),
    ] {
        assert_eq!(parse(&response(line)), Ok(blocked));
    }
    for unknown in [
        "", "failed", "disabled services = {\n", "disabled services = {\n}\ntruncated",
        &response(r#""com.threavity.todoball" => ?"#),
        &response("\"com.threavity.todoball\" => enabled\n\"com.threavity.todoball\" => disabled"),
    ] {
        assert_eq!(parse(unknown), Err(Status::Unavailable));
    }
}

#[test]
fn oversized_outputs_fail_closed() {
    let input = vec![b' '; LIMIT as usize + 1];
    assert_eq!(read_output(&input[..]), Err(Status::Unavailable));
}

#[test]
fn timeout_keeps_the_worker_slot_until_the_query_finishes() {
    static ACTIVE: AtomicBool = AtomicBool::new(false);
    let (release, wait) = mpsc::channel();
    let job = move || {
        wait.recv().unwrap();
        Ok(false)
    };
    assert_eq!(bounded(&ACTIVE, Duration::from_millis(10), job), Err(Status::Unavailable));
    assert_eq!(bounded(&ACTIVE, TIMEOUT, || Ok(true)), Err(Status::Unavailable));
    release.send(()).unwrap();
    let deadline = std::time::Instant::now() + TIMEOUT;
    while ACTIVE.load(Ordering::Acquire) && std::time::Instant::now() < deadline {
        thread::yield_now();
    }
    assert_eq!(bounded(&ACTIVE, TIMEOUT, || Ok(false)), Ok(false));
}

#[test]
fn detached_login_item_section_does_not_hide_launch_agent_overrides() {
    for (value, expected) in [("enabled", false), ("disabled", true)] {
        let data = format!("disabled services = {{\n \"com.threavity.todoball\" => {value}\n}}\n\nlogin item services = {{\n \"org.example.other\" => enabled\n}}\n");
        assert_eq!(parse(&data), Ok(expected));
    }
    for extra in ["disabled services = {\n}", "login item services = {", "unknown = {\n}",
                  "login item services = {\n}\ntruncated", "login item services = {\n}\nlogin item services = {\n}",
                  "login item services = {\n \"com.threavity.todoball\" => disabled\n}"] {
        assert_eq!(parse(&format!("disabled services = {{\n}}\n{extra}")), Err(Status::Unavailable));
    }
}
