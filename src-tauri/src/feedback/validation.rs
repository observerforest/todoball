use serde_json::Value;

pub(super) const MAX_REQUEST_BYTES: usize = 20 * 1024;
const FIELDS: [&str; 9] = [
    "submission_id", "created_at", "category", "area", "message", "contact_email",
    "include_environment", "environment", "language",
];

/// Accept only the agreed feedback fields. Never attach app state or device details here.
pub(super) fn validate_payload(payload: &Value) -> Result<(), &'static str> {
    let invalid = Err("invalid_request");
    let Some(object) = payload.as_object() else { return invalid };
    if object.keys().any(|key| !FIELDS.contains(&key.as_str())) {
        return invalid;
    }
    if !valid_id(string(payload, "submission_id")) {
        return invalid;
    }
    let created_at = string(payload, "created_at");
    if !valid_datetime(created_at) {
        return invalid;
    }
    // Older clients may include classification; absence must not invent a default.
    if (object.contains_key("category") && !["bug", "suggestion"].contains(&string(payload, "category")))
        || (object.contains_key("area") && !["capture", "tasks", "schedule", "timer", "sync", "mcp", "other"].contains(&string(payload, "area")))
        || !["zh", "en"].contains(&string(payload, "language"))
    {
        return invalid;
    }
    let message = string(payload, "message");
    if message.trim().is_empty() || message.chars().count() > 4000
        || message.chars().any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
    {
        return invalid;
    }
    if let Some(email) = payload.get("contact_email") {
        let Some(email) = email.as_str() else { return invalid };
        if !valid_email(email) { return invalid; }
    }
    let Some(include_environment) = payload.get("include_environment").and_then(Value::as_bool) else {
        return invalid;
    };
    let environment = payload.get("environment");
    match (include_environment, environment) {
        (false, None) => (),
        (true, Some(value)) if valid_environment(value) => (),
        _ => return invalid,
    }
    match serde_json::to_vec(payload) {
        Ok(bytes) if bytes.len() <= MAX_REQUEST_BYTES => Ok(()),
        _ => invalid,
    }
}

pub(super) fn string<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or("")
}

/// UUID v4 only; invalid strings must not be echoed back as reference identifiers.
pub(super) fn valid_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && bytes[14] == b'4'
        && matches!(bytes[19], b'8' | b'9' | b'a' | b'b')
        && bytes.iter().enumerate().all(|(index, byte)| {
            if [8, 13, 18, 23].contains(&index) { *byte == b'-' }
            else { byte.is_ascii_digit() || (b'a'..=b'f').contains(byte) }
        })
}

/// Numeric dotted OS versions avoid leaking host names or vendor-specific descriptions.
pub(super) fn numeric_version(value: &str) -> bool {
    !value.is_empty() && value.len() <= 32 && value.split('.').count() <= 5
        && value.split('.').all(|part| !part.is_empty() && part.len() <= 5 && part.bytes().all(|b| b.is_ascii_digit()))
}

fn valid_environment(value: &Value) -> bool {
    let Some(object) = value.as_object() else { return false };
    object.len() == 3
        && object.keys().all(|key| ["app_version", "os_name", "os_version"].contains(&key.as_str()))
        && string(value, "app_version").len() <= 64
        && valid_app_version(string(value, "app_version"))
        && ["macOS", "Windows", "Linux"].contains(&string(value, "os_name"))
        && numeric_version(string(value, "os_version"))
}

fn valid_datetime(value: &str) -> bool {
    if !value.ends_with('Z') || ![20, 24].contains(&value.len()) { return false; }
    let Ok(parsed) = chrono::DateTime::parse_from_rfc3339(value) else { return false };
    if parsed.timestamp_subsec_nanos() >= 1_000_000_000 { return false; }
    let precision = if value.len() == 20 { chrono::SecondsFormat::Secs } else { chrono::SecondsFormat::Millis };
    parsed.to_rfc3339_opts(precision, true) == value
}

fn valid_app_version(value: &str) -> bool {
    let Ok(version) = semver::Version::parse(value) else { return false };
    version.major <= 9999 && version.minor <= 9999 && version.patch <= 9999
        && version.pre.len() <= 24 && version.build.is_empty()
}

fn valid_email(value: &str) -> bool {
    if value.is_empty() || value.len() > 254 || !value.is_ascii()
        || value.bytes().any(|b| b.is_ascii_whitespace() || b.is_ascii_control())
    {
        return false;
    }
    let Some((local, domain)) = value.split_once('@') else { return false };
    !local.is_empty() && local.len() <= 64 && !local.starts_with('.') && !local.ends_with('.')
        && !local.contains("..")
        && local.bytes().all(|b| b.is_ascii_alphanumeric() || b".!#$%&'*+-/=?^_`{|}~".contains(&b))
        && domain.contains('.')
        && domain.split('.').all(|part| !part.is_empty() && part.len() <= 63
            && !part.starts_with('-') && !part.ends_with('-')
            && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
}
