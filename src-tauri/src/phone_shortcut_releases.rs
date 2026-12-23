//! Signed installers as shipped, keyed by their exact on-disk names.
//! Keep these bytes fixed when changing the live bundles. Include only
//! officially released payloads, never a development build.
pub(super) const RELEASED: &[(&str, &[u8])] = &[
    ("TodoBall Capture.shortcut", include_bytes!("phone_shortcut_releases/v0.6.0/TodoBall-Capture-en.shortcut")),
    ("TodoBall Reminder.shortcut", include_bytes!("phone_shortcut_releases/v0.6.0/TodoBall-Reminder-en.shortcut")),
    ("TodoBall速记.shortcut", include_bytes!("phone_shortcut_releases/v0.6.0/TodoBall-Capture-zh.shortcut")),
    ("TodoBall速记提醒.shortcut", include_bytes!("phone_shortcut_releases/v0.6.0/TodoBall-Reminder-zh.shortcut")),
];
