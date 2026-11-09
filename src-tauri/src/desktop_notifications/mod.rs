//! Desktop delivery adapters. Success means the OS accepted the request (macOS)
//! or the existing plugin accepted the handoff (other platforms), not that a
//! banner was displayed. System notification permissions and Focus still apply.

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub use macos::{initialize, send};

#[cfg(not(target_os = "macos"))]
mod plugin;
#[cfg(not(target_os = "macos"))]
pub use plugin::{initialize, send};
