//! Installer-only maintenance, kept separate from the MCP stdio transport.
#[cfg(any(windows, test))]
mod policy;
#[cfg(any(windows, test))]
mod diagnostics;
#[cfg(windows)]
mod windows_paths;
#[cfg(windows)]
mod windows;

/// Handle an explicitly requested installation maintenance mode before opening stdio.
/// Unrelated arguments continue to the existing MCP transport without reading data.
pub fn dispatch() -> Option<i32> {
    let arguments: Vec<_> = std::env::args_os().skip(1).collect();
    if arguments.first().is_none_or(|value| value != "--prepare-install") { return None; }
    #[cfg(windows)]
    {
        let result = windows::run(&arguments[1..]);
        let (code, text) = match result {
            Ok(policy::Outcome::Prepared) => (0, "prepared"),
            Ok(policy::Outcome::NotInstalled) => (0, "not-installed"),
            Err(error) => (1, error.code()),
        };
        println!("{text}");
        Some(code)
    }
    #[cfg(not(windows))]
    { println!("unsupported-platform"); Some(1) }
}
