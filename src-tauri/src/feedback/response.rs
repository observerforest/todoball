use serde::{Deserialize, Serialize};

pub(super) const MAX_RESPONSE_BYTES: usize = 4096;

#[derive(Deserialize, Serialize, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct FeedbackResponse {
    pub submission_id: String,
    pub status: String,
    pub error_code: Option<String>,
}

impl FeedbackResponse {
    pub(super) fn unknown(id: &str) -> Self {
        Self { submission_id: id.to_owned(), status: "unknown".to_owned(), error_code: Some("delivery_unknown".to_owned()) }
    }

    pub(super) fn rejected(id: &str, code: &str) -> Self {
        Self { submission_id: id.to_owned(), status: "rejected".to_owned(), error_code: Some(code.to_owned()) }
    }
}

/// Testable HTTP response boundary, with no raw provider errors exposed to the UI.
pub(super) struct WireResponse {
    pub status: u16,
    pub content_type: String,
    pub body: Vec<u8>,
}

/// Only a matching, bounded, schema-valid response can acknowledge delivery.
pub(super) fn decode_reply(id: &str, response: WireResponse) -> FeedbackResponse {
    let unknown = || FeedbackResponse::unknown(id);
    if response.body.len() > MAX_RESPONSE_BYTES
        || response.content_type.split(';').next().unwrap_or("").trim() != "application/json"
    {
        return unknown();
    }
    let Ok(mut value) = serde_json::from_slice::<serde_json::Value>(&response.body) else { return unknown() };
    // Option deserialization alone would accept a missing error_code, which is not the contract.
    if value.as_object().is_none_or(|object| object.len() != 3 || !object.contains_key("error_code")) {
        return unknown();
    }
    // A disabled/invalid-request endpoint can reject before reading a reference from the body.
    // This never acknowledges delivery; accepted or unknown responses still require the exact ID.
    if value.get("submission_id").is_some_and(serde_json::Value::is_null)
        && value.get("status").and_then(serde_json::Value::as_str) == Some("rejected")
    {
        value["submission_id"] = serde_json::Value::String(id.to_owned());
    }
    let Ok(reply) = serde_json::from_value::<FeedbackResponse>(value) else { return unknown() };
    if reply.submission_id != id { return unknown(); }
    let valid = match (reply.status.as_str(), reply.error_code.as_deref()) {
        ("accepted", None) => (200..300).contains(&response.status),
        ("unknown", Some("delivery_unknown")) => (200..300).contains(&response.status),
        ("rejected", Some("invalid_request" | "sensitive_content" | "rate_limited" | "unavailable" | "expired_request")) => (400..600).contains(&response.status),
        _ => false,
    };
    if valid { reply } else { unknown() }
}
