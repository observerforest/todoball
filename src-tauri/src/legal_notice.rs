//! Read a single public notice. The webview never supplies a URL, headers or request body.
#[path = "legal_notice_model.rs"]
mod model;

use model::{decode, Notice, MAX_BYTES};
use std::time::Duration;

fn request(document: &str, language: &str) -> Result<reqwest::RequestBuilder, ()> {
    if !matches!(document, "privacy" | "rights" | "services" | "terms")
        || !matches!(language, "zh" | "en")
    {
        return Err(());
    }
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .retry(reqwest::retry::never())
        .referer(false)
        .connect_timeout(Duration::from_secs(3))
        .timeout(Duration::from_secs(6))
        .build().map_err(|_| ())?;
    Ok(client.get(format!("https://todoball.com/legal/{document}.{language}.json"))
        .header(reqwest::header::ACCEPT, "application/json"))
}

fn valid_response(status: u16, content_type: &str, length: Option<u64>) -> bool {
    status == 200
        && content_type.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("application/json")
        && !length.is_some_and(|size| size > MAX_BYTES as u64)
}

fn append_chunk(body: &mut Vec<u8>, chunk: &[u8]) -> Result<(), ()> {
    if body.len().saturating_add(chunk.len()) > MAX_BYTES { return Err(()); }
    body.extend_from_slice(chunk);
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_legal_notice(document: String, language: String) -> Result<Notice, ()> {
    let mut response = request(&document, &language)?.send().await.map_err(|_| ())?;
    let content_type = response.headers().get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok()).unwrap_or("");
    if !valid_response(response.status().as_u16(), content_type, response.content_length()) {
        return Err(());
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        append_chunk(&mut body, &chunk)?;
    }
    decode(&body)
}

#[cfg(test)]
#[path = "legal_notice_tests.rs"]
mod tests;
