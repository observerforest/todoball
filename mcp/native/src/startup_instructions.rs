//! State-independent connection instructions; current preferences belong in read_protocol.
use serde_json::Value;

pub fn instructions() -> String {
    let content: Value = serde_json::from_str(include_str!("../generated/protocol-content.json"))
        .expect("generated protocol JSON");
    content["startupInstructions"].as_str()
        .expect("generated startup instructions").to_owned()
}
