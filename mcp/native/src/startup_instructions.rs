//! A connection-time snapshot of the existing opt-in, never a replacement for read_protocol.
use std::path::Path;
use serde_json::Value;

pub fn read(directory: &Path) -> String {
    // Missing, corrupt or unavailable data cannot grant automatic-collection permission.
    // The read_protocol tool still reports storage errors rather than treating them as empty notes.
    let enabled = crate::protocol::read(directory).map(|value| value.auto_collect).unwrap_or(false);
    let content: Value = serde_json::from_str(include_str!("../generated/protocol-content.json"))
        .expect("generated protocol JSON");
    content["startupInstructions"][if enabled { "on" } else { "off" }].as_str()
        .expect("generated startup instructions").to_owned()
}
