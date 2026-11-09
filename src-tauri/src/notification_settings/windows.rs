use super::model::{Authorization, NotificationStatus, Platform};
use std::ffi::c_void;
use tauri::AppHandle;
use ::windows::UI::Notifications::{NotificationSetting, ToastNotificationManager};

fn current_authorization(app: &AppHandle) -> Option<Authorization> {
    let executable = tauri::utils::platform::current_exe().ok()?;
    let directory = executable.parent()?.display().to_string();
    // Match tauri-plugin-notification's installed-app check. Its development
    // fallback uses PowerShell's identity, which is not TodoBall authorization.
    if directory.ends_with("\\target\\debug") || directory.ends_with("\\target\\release") {
        return None;
    }
    let notifier = ToastNotificationManager::CreateToastNotifierWithId(
        &::windows::core::HSTRING::from(app.config().identifier.as_str()),
    )
    .ok()?;
    match notifier.Setting().ok()? {
        NotificationSetting::Enabled => Some(Authorization::Authorized),
        NotificationSetting::DisabledForApplication
        | NotificationSetting::DisabledForUser
        | NotificationSetting::DisabledByGroupPolicy
        | NotificationSetting::DisabledByManifest => Some(Authorization::Denied),
        _ => None,
    }
}

pub fn status(app: &AppHandle) -> Result<NotificationStatus, String> {
    Ok(NotificationStatus {
        authorization: current_authorization(app).unwrap_or(Authorization::Unknown),
        // ToastNotifier.Setting does not expose the individual banner/sound flags.
        alerts: None,
        sound: None,
        can_open_settings: true,
        platform: Platform::Windows,
    })
}

pub fn request_permission(app: &AppHandle) -> Result<NotificationStatus, String> {
    // Desktop Windows has no equivalent first-request permission dialog.
    status(app)
}

#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        window: *mut c_void,
        operation: *const u16,
        file: *const u16,
        parameters: *const u16,
        directory: *const u16,
        show: i32,
    ) -> isize;
}

pub fn open_settings(_app: &AppHandle) -> Result<(), String> {
    let operation: Vec<u16> = "open\0".encode_utf16().collect();
    let uri: Vec<u16> = "ms-settings:notifications\0".encode_utf16().collect();
    // The OS accepts a fixed URI. No command interpreter or external URL input.
    let result = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            operation.as_ptr(),
            uri.as_ptr(),
            std::ptr::null(),
            std::ptr::null(),
            1,
        )
    };
    if result > 32 {
        Ok(())
    } else {
        Err("notification_settings_open_failed".into())
    }
}
