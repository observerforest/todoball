mod validation;
mod response;
mod transport;
mod environment;

pub use environment::FeedbackEnvironment;
pub use response::FeedbackResponse;

/// Return the three opt-in environment fields without reading user documents or application data.
#[tauri::command]
pub fn feedback_environment() -> Result<FeedbackEnvironment, &'static str> {
    environment::read()
}

/// Send only the explicitly submitted form once. Unknown delivery is never retried here.
#[tauri::command]
pub async fn submit_feedback(payload: serde_json::Value) -> FeedbackResponse {
    transport::submit_with(payload, transport::post).await
}

#[cfg(test)]
mod tests;
#[cfg(test)]
mod transport_tests;
