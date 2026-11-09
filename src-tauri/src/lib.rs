mod shell;
mod storage;
mod protocol;
mod protocol_lock;
mod language;
mod shortcut;
mod apple_reminders;
mod phone_shortcut;
mod phone_captures;
mod mcp_connection;
mod help;
mod notification_settings;
mod desktop_notifications;

use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WindowEvent,
};

/// A pending reminder, sent over from the panel. `at` is a Unix time in milliseconds.
#[derive(Deserialize, Clone)]
struct Reminder {
    id: String,
    text: String,
    at: i64,
}

/// Reminders are checked here in Rust rather than in the page, because the page's
/// timers can be slowed down while the panel is hidden.
#[derive(Default)]
struct Reminders(Mutex<Vec<Reminder>>);

#[tauri::command]
fn set_reminders(app: AppHandle, list: Vec<Reminder>) {
    if let Ok(mut l) = app.state::<Reminders>().0.lock() {
        *l = list;
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Every second: fire a system notification for each reminder that is due,
/// and tell the panel so it marks that item as reminded.
fn start_reminder_loop(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let due: Vec<Reminder> = {
            let state = app.state::<Reminders>();
            let Ok(mut l) = state.0.lock() else { continue };
            let now = now_ms();
            let (due, keep) = l.drain(..).partition(|r| r.at <= now);
            *l = keep;
            due
        };
        for r in due {
            let _ = desktop_notifications::send(
                &app, &format!("{}:{}", r.id, r.at),
                app.state::<language::LanguageState>().reminder_title(), &r.text,
            );
            let _ = app.emit("reminder-fired", r.id);
        }
    });
}

pub fn run() {
    tauri::Builder::default()
        .manage(shell::ShellState::default())
        .manage(Reminders::default())
        .manage(apple_reminders::AppleRemindersState::default())
        .manage(shortcut::ShortcutStateData::default())
        // Detect a second launch before notifications, shortcuts or app setup run.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            shell::reveal(app);
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_positioner::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(shortcut::handle)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            shortcut::set_shortcut,
            shortcut::set_shortcut_recording,
            language::set_language,
            shell::set_pinned,
            shell::set_always_on_top,
            shell::set_ghost,
            shell::fit_ghost,
            shell::shell_ready,
            shell::plan_shell,
            shell::prepare_shell,
            shell::finish_shell,
            set_reminders,
            apple_reminders::apple_reminders_status,
            apple_reminders::apple_reminders_connect,
            apple_reminders::apple_reminders_enable,
            apple_reminders::apple_reminders_create_list,
            apple_reminders::apple_reminders_pause,
            apple_reminders::apple_reminders_sync,
            phone_shortcut::prepare_phone_shortcut,
            phone_shortcut::export_phone_shortcut,
            phone_captures::read_phone_captures,
            phone_captures::ack_phone_capture,
            storage::storage_info,
            mcp_connection::mcp_connection_info,
            help::open_project_homepage,
            notification_settings::desktop_notification_status,
            notification_settings::request_desktop_notification_permission,
            notification_settings::open_desktop_notification_settings,
            storage::read_text,
            storage::write_data,
            storage::write_data_if_unchanged,
            protocol::write_protocol,
            storage::consume_inbox
        ])
        .setup(move |app| {
            if let Err(error) = desktop_notifications::initialize(app.handle()) {
                eprintln!("Desktop notifications unavailable: {error}");
            }
            app.manage(storage::Storage::init(app.handle()));
            storage::start_watcher(app.handle().clone());
            phone_captures::start_watcher(app.handle().clone());

            // Mac: no Dock icon, live only in the menu bar.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let toggle_ball = MenuItem::with_id(app, "ball", "显示 / 隐藏悬浮球", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出 TodoBall", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&toggle_ball, &quit])?;
            app.manage(language::LanguageState::new(toggle_ball, quit));
            let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;

            TrayIconBuilder::with_id("main-tray")
                .icon(icon)
                .icon_as_template(true) // Mac: follows light/dark menu bar automatically
                .tooltip("TodoBall")
                .menu(&menu)
                .show_menu_on_left_click(false) // left click opens the panel, right click shows the menu
                .on_menu_event(|app, event| {
                    match event.id().as_ref() {
                        "quit" => app.exit(0),
                        "ball" => shell::toggle_visible(app),
                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    let app = tray.app_handle();
                    tauri_plugin_positioner::on_tray_event(app, &event);
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        shell::toggle(app);
                    }
                })
                .build(app)?;

            // The page restores the saved shortcut. A conflict must not prevent launch.
            start_reminder_loop(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Clicking elsewhere closes the panel, unless it's pinned or in ghost mode.
            if let WindowEvent::Focused(false) = event {
                if window.label() != "main" {
                    return;
                }
                shortcut::set_shortcut_recording(window.app_handle().clone(), false);
                shell::blur(window.app_handle());
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running TodoBall");
}
