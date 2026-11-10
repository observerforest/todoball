use super::response::{decode_reply, WireResponse};
use super::transport::{request, submit_with};
use serde_json::{json, Value};
use std::cell::Cell;

const ID: &str = "a186b747-8818-4056-ae50-e03e90c95a39";

fn payload() -> Value {
    json!({"submission_id": ID, "created_at": "2026-11-10T10:30:00.000Z",
        "category": "bug", "area": "capture", "message": "sample-only",
        "include_environment": false, "language": "en"})
}

fn reply(status: u16, value: Value) -> WireResponse {
    WireResponse { status, content_type: "application/json; charset=utf-8".into(), body: serde_json::to_vec(&value).unwrap() }
}

#[test]
fn sends_valid_payload_exactly_once_without_adding_environment() {
    let calls = Cell::new(0);
    let outcome = tauri::async_runtime::block_on(submit_with(payload(), |bytes| {
        calls.set(calls.get() + 1);
        assert_eq!(serde_json::from_slice::<Value>(&bytes).unwrap(), payload());
        std::future::ready(Ok(reply(200, json!({"submission_id":ID,"status":"accepted","error_code":null}))))
    }));
    assert_eq!(calls.get(), 1);
    assert_eq!(outcome.status, "accepted");
    assert_eq!(outcome.submission_id, ID);
}

#[test]
fn invalid_input_is_rejected_without_any_transport_call() {
    let mut input = payload();
    input["include_environment"] = json!(true);
    let outcome = tauri::async_runtime::block_on(submit_with(input, |_| async { panic!("must not send") }));
    assert_eq!(outcome.status, "rejected");
    assert_eq!(outcome.error_code.as_deref(), Some("invalid_request"));
}

#[test]
fn failed_send_stays_unknown_without_retry_or_provider_details() {
    let calls = Cell::new(0);
    let outcome = tauri::async_runtime::block_on(submit_with(payload(), |_| {
        calls.set(calls.get() + 1);
        std::future::ready(Err(()))
    }));
    assert_eq!(calls.get(), 1);
    assert_eq!(serde_json::to_value(outcome).unwrap(), json!({
        "submission_id":ID,"status":"unknown","error_code":"delivery_unknown"
    }));
}

#[test]
fn reply_requires_matching_reference_allowed_status_code_and_complete_fields() {
    let accepted = json!({"submission_id":ID,"status":"accepted","error_code":null});
    assert_eq!(decode_reply(ID, reply(200, accepted.clone())).status, "accepted");
    let rejected = json!({"submission_id":ID,"status":"rejected","error_code":"rate_limited"});
    assert_eq!(decode_reply(ID, reply(429, rejected)).status, "rejected");
    for invalid in [
        json!({"submission_id":"different","status":"accepted","error_code":null}),
        json!({"submission_id":ID,"status":"accepted","error_code":"unavailable"}),
        json!({"submission_id":ID,"status":"rejected","error_code":"private provider error"}),
        json!({"submission_id":ID,"status":"accepted"}),
        json!({"submission_id":ID,"status":"accepted","error_code":null,"private":"sample"}),
    ] {
        let outcome = decode_reply(ID, reply(200, invalid));
        assert_eq!(outcome.status, "unknown");
        assert_eq!(outcome.error_code.as_deref(), Some("delivery_unknown"));
    }
    for status in [301, 403, 500] {
        assert_eq!(decode_reply(ID, reply(status, accepted.clone())).status, "unknown");
    }
}

#[test]
fn rejection_before_server_reads_the_body_can_omit_reference_but_never_acknowledge_delivery() {
    let result = decode_reply(ID, reply(503, json!({"submission_id":null,"status":"rejected","error_code":"unavailable"})));
    assert_eq!(result.status, "rejected");
    assert_eq!(result.submission_id, ID);
    for status in ["accepted", "unknown"] {
        let result = decode_reply(ID, reply(200, json!({"submission_id":null,"status":status,"error_code":null})));
        assert_eq!(result.status, "unknown");
    }
}

#[test]
fn oversized_or_non_json_responses_cannot_be_treated_as_success() {
    for response in [
        WireResponse { status:200,content_type:"text/html".into(),body:b"private provider page".to_vec() },
        WireResponse { status:200,content_type:"application/json".into(),body:vec![b' ';4097] },
        WireResponse { status:200,content_type:"application/json".into(),body:b"bad-json".to_vec() },
    ] {
        assert_eq!(decode_reply(ID, response).status, "unknown");
    }
}

#[test]
fn native_request_builds_with_existing_tls_provider_and_fixed_target_without_sending() {
    let request = request(b"{}".to_vec()).unwrap().build().unwrap();
    assert_eq!(request.method(), reqwest::Method::POST);
    assert_eq!(request.url().as_str(), "https://todoball.com/api/feedback");
    assert_eq!(request.headers()[reqwest::header::CONTENT_TYPE], "application/json");
    assert!(request.headers().get(reqwest::header::AUTHORIZATION).is_none());
    assert_eq!(request.body().unwrap().as_bytes(), Some(&b"{}"[..]));
}
