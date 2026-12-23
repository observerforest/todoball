#[test]
fn uninstall_deletes_only_our_exact_run_value_outside_updates() {
    let source = include_str!("../../windows/installer.nsi").replace("\r\n", "\n");
    let section = source.split_once("Section Uninstall\n").unwrap().1
        .split_once("SectionEnd").unwrap().0;
    assert!(!section.contains(r#"DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run""#));
    assert!(section.contains("${If} $UpdateMode <> 1\n    Call un.RemoveTodoBallRunValue\n  ${EndIf}"));
    let function = source.split_once("Function un.RemoveTodoBallRunValue\n").unwrap().1
        .split_once("FunctionEnd").unwrap().0;
    assert!(!function.contains("StartupApproved"));
    let mut rest = function;
    for required in [
        "CreateTransaction", "RegOpenKeyTransactedW", "0x80000001",
        r"Software\Microsoft\Windows\CurrentVersion\Run", "RegQueryValueExW",
        "REG_SZ", r#"$\"$INSTDIR\${MAINBINARYNAME}.exe$\" --launch-at-login"#,
        "RtlCompareMemory", "RegDeleteValueW", "RegQueryValueExW", "CommitTransaction",
    ] {
        rest = rest.split_once(required).unwrap_or_else(|| panic!("missing {required}")).1;
    }
}
