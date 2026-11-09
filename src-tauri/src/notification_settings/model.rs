use serde::{Deserialize, Serialize};

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Authorization {
    NotDetermined,
    Authorized,
    Denied,
    Unknown,
    Unsupported,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Macos,
    Windows,
    Other,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationStatus {
    pub authorization: Authorization,
    pub alerts: Option<bool>,
    pub sound: Option<bool>,
    pub can_open_settings: bool,
    pub platform: Platform,
}
