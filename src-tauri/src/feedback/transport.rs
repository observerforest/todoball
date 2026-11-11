use super::response::{decode_reply, FeedbackResponse, WireResponse, MAX_RESPONSE_BYTES};
use super::validation::{string, valid_id, validate_payload};
use serde_json::Value;
use std::future::Future;
use std::time::Duration;

const ENDPOINT: &str = "https://todoball.com/api/feedback";

/// Validate once, send at most once, and preserve an unknown result without automatic retry.
pub(super) async fn submit_with<F, Fut>(payload: Value, send: F) -> FeedbackResponse
where
    F: FnOnce(Vec<u8>) -> Fut,
    Fut: Future<Output = Result<WireResponse, ()>>,
{
    let candidate = string(&payload, "submission_id");
    let id = if valid_id(candidate) { candidate } else { "" };
    if let Err(code) = validate_payload(&payload) {
        return FeedbackResponse::rejected(id, code);
    }
    let Ok(body) = serde_json::to_vec(&payload) else {
        return FeedbackResponse::rejected(id, "invalid_request");
    };
    match send(body).await {
        Ok(reply) => decode_reply(id, reply),
        Err(()) => FeedbackResponse::unknown(id),
    }
}

/// The destination is fixed in native code; no URL, headers or credentials come from the form.
pub(super) async fn post(body: Vec<u8>) -> Result<WireResponse, ()> {
    let mut response = request(body)?.send().await.map_err(|_| ())?;
    if response.status().is_redirection()
        || response.content_length().is_some_and(|length| length > MAX_RESPONSE_BYTES as u64)
    {
        return Err(());
    }
    let content_type = response.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok()).unwrap_or("").to_owned();
    if content_type.split(';').next().unwrap_or("").trim() != "application/json" {
        return Err(());
    }
    let status = response.status().as_u16();
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if bytes.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES { return Err(()); }
        bytes.extend_from_slice(&chunk);
    }
    Ok(WireResponse { status, content_type, body: bytes })
}

pub(super) fn request(body: Vec<u8>) -> Result<reqwest::RequestBuilder, ()> {
    let client = client_builder().build().map_err(|_| ())?;
    Ok(client.post(ENDPOINT)
        .header(reqwest::header::CONTENT_TYPE, "application/json")
        .header(reqwest::header::ACCEPT, "application/json")
        .body(body))
}

fn client_builder() -> reqwest::ClientBuilder {
    // Reuse the same ring provider as the updater. Feedback may be sent before any update check.
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        // Mail acceptance and issue creation happen before the first response byte.
        // Keep one total budget; a shorter read timeout can hide a successful submission.
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(10))
        .referer(false)
        .user_agent("TodoBall-Feedback")
}

#[cfg(test)]
#[path = "transport_deadline_tests.rs"]
mod deadline_tests;
