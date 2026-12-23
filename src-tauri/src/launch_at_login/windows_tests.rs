use super::*;

#[test]
fn run_value_must_be_exact_including_quoting_terminator_and_arguments() {
    let actual = command(r"C:\My Apps\TodoBall\todoball.exe").unwrap();
    assert_eq!(actual, r#""C:\My Apps\TodoBall\todoball.exe" --launch-at-login"#);
    let expected = wide_bytes(&actual);
    assert_eq!(owned(&actual, true, &expected), Ok(()));
    assert_eq!(owned(&actual, false, &expected), Err(Status::Conflict));
    for other in [
        wide_bytes(&actual.replace("My Apps", "Other")),
        wide_bytes(&(actual.clone() + " --extra")),
        wide_bytes(&(actual.clone() + "\0trailing")),
        expected[..expected.len()-2].to_vec(),
    ] {
        assert_eq!(owned(&actual, true, &other), Err(Status::Conflict));
    }
}

#[test]
fn run_entry_must_use_a_local_unambiguous_command() {
    for path in [
        r"\\server\todoball.exe", r"relative\todoball.exe", r"C:\..\todoball.exe",
        r#"C:\bad"\todoball.exe"#, r"C:\Other.exe", r"C:\Folder\todoball.exe:stream",
        &format!(r"C:\{}\todoball.exe", "a".repeat(240)),
    ] {
        assert_eq!(command(path), Err(Status::Unavailable));
    }
}

#[test]
fn system_decisions_must_be_known_and_are_never_rewritten() {
    for (first, expected) in [(2, false), (3, true), (6, false), (7, true)] {
        let mut bytes = [0; 12];
        bytes[0] = first;
        assert_eq!(blocked(true, &bytes), Ok(expected));
    }
    assert_eq!(blocked(false, &[2; 12]), Err(Status::Unavailable));
    assert_eq!(blocked(true, &[2, 0, 0]), Err(Status::Unavailable));
    assert_eq!(blocked(true, &[0; 12]), Err(Status::Unavailable));
}

#[test]
fn only_enabling_a_missing_run_key_can_create_the_leaf() {
    use std::io::Error;
    let missing = || Err(Error::from_raw_os_error(2));
    assert_eq!(writable_key(true, missing(), || Ok(("Run", true))), Ok("Run"));
    assert_eq!(writable_key(true, missing(), || Ok(("race", false))), Err(Status::Conflict));
    assert_eq!(writable_key(true, Ok("Run"), || panic!()), Ok("Run"));
    assert_eq!(writable_key(false, Ok("Run"), || panic!()), Ok("Run"));
    assert_eq!(writable_key::<&str>(false, missing(), || panic!()), Err(Status::Unavailable));
    for code in [3, 5, 32] {
        assert_eq!(writable_key::<()>(true, Err(Error::from_raw_os_error(code)), || panic!()),
                   Err(Status::Unavailable));
    }
}
