//! Bounded installer diagnostics. Never include caller paths, usernames or data.
use super::policy::Error;

pub(super) fn message(stage: &str, level: &str, operation: &str, win32: Option<u32>, reason: &str) -> String {
    format!("install-maintenance stage={stage} path={level} operation={operation} GetLastError={} source={} reason={reason}",
        win32.unwrap_or(0), if win32.is_some() { "win32" } else { "policy" })
}

pub(super) fn fail(error: Error, stage: &'static str, level: &'static str, operation: &'static str, win32: Option<u32>, reason: &'static str) -> Error {
    eprintln!("{}", message(stage, level, operation, win32, reason));
    error
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn diagnostics_distinguish_api_errors_from_policy_rejections() {
        assert_eq!(message("validate", "mcp/bin/win-x64", "CreateFileW", Some(5), "open-failed"),
            "install-maintenance stage=validate path=mcp/bin/win-x64 operation=CreateFileW GetLastError=5 source=win32 reason=open-failed");
        assert!(message("park", "exe", "identity", None, "file-changed").contains("GetLastError=0 source=policy"));
    }
}
