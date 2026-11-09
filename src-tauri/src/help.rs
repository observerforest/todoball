use std::process::Command;

const HOMEPAGE: &str = "https://github.com/observerforest/todoball";

/// Open only the product homepage in the user's default browser, outside the card.
#[tauri::command]
pub async fn open_project_homepage() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(|| {
        #[cfg(target_os = "macos")]
        let mut command = Command::new("/usr/bin/open");
        #[cfg(target_os = "windows")]
        let mut command = {
            use std::os::windows::process::CommandExt;
            let mut command = Command::new("rundll32.exe");
            command.arg("url.dll,FileProtocolHandler");
            command.creation_flags(0x08000000);
            command
        };
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let mut command = Command::new("xdg-open");
        let status = command.arg(HOMEPAGE).status().map_err(|error| error.to_string())?;
        if status.success() { Ok(()) } else { Err("homepage_open_failed".to_string()) }
    }).await.map_err(|error| error.to_string())?
}
