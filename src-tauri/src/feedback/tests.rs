use super::validation::validate_payload;
use serde_json::{json, Value};

fn payload() -> Value {
    json!({
        "submission_id": "a186b747-8818-4056-ae50-e03e90c95a39",
        "created_at": "2026-11-10T10:30:00.000Z",
        "category": "bug", "area": "capture", "message": "A sample issue",
        "include_environment": false, "language": "en"
    })
}

#[test]
fn classification_is_optional_but_present_legacy_values_stay_validated() {
    for omitted in [vec![], vec!["category"], vec!["area"], vec!["category", "area"]] {
        let mut value = payload();
        for field in omitted { value.as_object_mut().unwrap().remove(field); }
        assert!(validate_payload(&value).is_ok());
    }
    for category in ["bug", "suggestion"] {
        for area in ["capture", "tasks", "schedule", "timer", "sync", "mcp", "other"] {
            let mut value = payload();
            value["category"] = json!(category); value["area"] = json!(area);
            assert!(validate_payload(&value).is_ok());
        }
    }
    for field in ["category", "area"] {
        for invalid in [Value::Null, json!(""), json!(0), json!(false), json!([]), json!({}), json!("private free text")] {
            let mut value = payload(); value[field] = invalid;
            assert_eq!(validate_payload(&value), Err("invalid_request"));
        }
    }
}

#[test]
fn rejects_unknown_payload_fields_before_transport() {
    let mut value = payload();
    value["file_path"] = json!("/private/test-only");
    assert_eq!(validate_payload(&value), Err("invalid_request"));
}

#[test]
fn environment_requires_explicit_consent_and_complete_numeric_versions() {
    let mut value = payload();
    value["environment"] = json!({"app_version": "0.5.0", "os_name": "macOS", "os_version": "26.0.1"});
    assert_eq!(validate_payload(&value), Err("invalid_request"));
    value["include_environment"] = json!(true);
    assert!(validate_payload(&value).is_ok());
    value["environment"]["home"] = json!("/private/test-only");
    assert_eq!(validate_payload(&value), Err("invalid_request"));
    value["environment"].as_object_mut().unwrap().remove("home");
    value["environment"]["os_version"] = json!("account-name");
    assert_eq!(validate_payload(&value), Err("invalid_request"));
    value.as_object_mut().unwrap().remove("environment");
    assert_eq!(validate_payload(&value), Err("invalid_request"));
}

#[test]
fn messages_count_unicode_characters_and_reject_empty_or_oversized_bodies() {
    let mut value = payload();
    value["message"] = json!("球".repeat(4000));
    assert!(validate_payload(&value).is_ok());
    value["message"] = json!("球".repeat(4001));
    assert_eq!(validate_payload(&value), Err("invalid_request"));
    value["message"] = json!("  \n ");
    assert_eq!(validate_payload(&value), Err("invalid_request"));
    value["message"] = json!("\u{0001}".repeat(4000));
    assert_eq!(validate_payload(&value), Err("invalid_request"));
}

#[test]
fn rejects_wrong_identifier_datetime_enum_and_email_shapes() {
    for (field, invalid) in [
        ("submission_id", json!("not-an-id")),
        ("submission_id", json!("a186b747-8818-1056-ae50-e03e90c95a39")),
        ("created_at", json!("2026-02-30T10:30:00.000Z")),
        ("created_at", json!("yesterday")),
        ("created_at", json!("2026-11-10")),
        ("category", json!("private-message")),
        ("area", json!("account secret")),
        ("language", json!("fr")),
        ("include_environment", json!("false")),
        ("contact_email", json!("x@example.test\r\nBcc: injected@example.test")),
        ("contact_email", json!("not-mail")),
    ] {
        let mut value = payload();
        value[field] = invalid;
        assert_eq!(validate_payload(&value), Err("invalid_request"), "{field}");
    }
}

#[test]
fn accepts_only_the_confirmed_optional_fields() {
    let mut value = payload();
    assert!(validate_payload(&value).is_ok());
    value["contact_email"] = json!("person@example.test");
    assert!(validate_payload(&value).is_ok());
    value["contact_email"] = Value::Null;
    assert_eq!(validate_payload(&value), Err("invalid_request"));
    value.as_object_mut().unwrap().remove("contact_email");
    value["environment"] = Value::Null;
    assert_eq!(validate_payload(&value), Err("invalid_request"));
}

#[test]
fn native_and_service_share_canonical_wire_datetime_and_version_formats() {
    let mut value = payload();
    for datetime in ["2026-11-10T10:30:00+00:00", "2026-11-10T10:30:00.1Z", "2026-11-10T10:30:60.000Z"] {
        value["created_at"] = json!(datetime);
        assert_eq!(validate_payload(&value), Err("invalid_request"));
    }
    value["created_at"] = json!("2026-11-10T10:30:00Z");
    assert!(validate_payload(&value).is_ok());
    value["include_environment"] = json!(true);
    value["environment"] = json!({"app_version":"0.5.0+private","os_name":"Windows","os_version":"10.0.26100"});
    assert_eq!(validate_payload(&value), Err("invalid_request"));
    value["environment"]["app_version"] = json!("0.5.0-rc.1");
    assert!(validate_payload(&value).is_ok());
    value["environment"]["os_version"] = json!("123456.1");
    assert_eq!(validate_payload(&value), Err("invalid_request"));
}
