//! Installer-only maintenance, kept separate from the MCP stdio transport.
#[cfg(any(windows, test))]
mod policy;
#[cfg(any(windows, test))]
mod diagnostics;
#[cfg(any(windows, test))]
#[path = "../../../../src-tauri/src/reconnect_notice/model.rs"]
mod report;
#[cfg(any(windows, test))]
mod parent_identity;
#[cfg(windows)]
mod windows_parents;
#[cfg(windows)]
mod windows_notice_files;
#[cfg(windows)]
mod windows_notice;
#[cfg(windows)]
mod windows_paths;
#[cfg(windows)]
mod windows;

/// Handle an explicitly requested installation maintenance mode before opening stdio.
/// Unrelated arguments continue to the existing MCP transport without reading data.
pub fn dispatch() -> Option<i32> {
    let arguments: Vec<_> = std::env::args_os().skip(1).collect();
    let mode = arguments.first()?.to_str()?;
    if !matches!(mode, "--prepare-install" | "--publish-install-notice") { return None; }
    #[cfg(windows)]
    {
        // Publication has a separate metadata-only call graph; even malformed
        // publication arguments cannot enter process enumeration or termination.
        if mode == "--publish-install-notice" {
            let (code, text) = match windows_notice::publish(&arguments[1..]) {
                Ok(windows_notice::Published::Verified) => (0, "published"),
                Ok(windows_notice::Published::Warning) => (2, "published-with-warning"),
                Err(error) => (1, error.code()),
            };
            println!("{text}"); return Some(code);
        }
        let result = windows::run(&arguments[1..]);
        let (code, text) = match result {
            Ok(policy::Outcome::Prepared(_)) => (0, "prepared"),
            Ok(policy::Outcome::NotInstalled) => (0, "not-installed"),
            Err(error) => (1, error.code()),
        };
        println!("{text}");
        Some(code)
    }
    #[cfg(not(windows))]
    { println!("unsupported-platform"); Some(1) }
}
