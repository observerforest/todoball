mod quit;
mod launch_at_login;
mod login_commands;
mod legal_notice;
mod shell;
mod minimize;
mod storage;
mod task_schema;
mod protocol;
mod protocol_lock;
mod language;
mod shortcut;
mod capture;
mod apple_reminders;
mod phone_shortcut;
mod phone_shortcut_install;
mod phone_captures;
mod mcp_connection;
mod help;
mod notification_settings;
mod desktop_notifications;
mod reminders;
mod updater;
mod reconnect_notice;
mod feedback;
use tauri::{
    image::Image,
    menu::MenuItem,
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Manager, WindowEvent,
};

pub(crate) fn login_launch() -> bool {
    std::env::args_os().skip(1).any(|argument| argument == "--launch-at-login")
}

pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.activate_ignoring_other_apps(!login_launch());
    builder
        .manage(quit::Quit::default())
        .manage(shell::ShellState::default())
        .manage(minimize::MinimizeState::default())
        .manage(reminders::Reminders::default())
        .manage(apple_reminders::AppleRemindersState::default())
        .manage(shortcut::ShortcutStateData::default())
        .manage(capture::CaptureState::default())
        .manage(updater::UpdaterState::default())
        // Detect a second launch before notifications, shortcuts or app setup run.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !args.iter().any(|arg| arg == "--launch-at-login") { shell::reveal(app); }
        }))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_positioner::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(shortcut::handle)
                .build(),
        )
        .invoke_handler(capture::access::guard(tauri::generate_handler![
            login_commands::launch_at_login_status,
            login_commands::set_launch_at_login,
            legal_notice::get_legal_notice,
            quit::finish_quit,
            quit::update_quit_timeout,
            feedback::feedback_environment,
            feedback::submit_feedback,
            updater::updater_check,
            updater::updater_download,
            updater::updater_install,
            shortcut::set_shortcut,
            shortcut::set_shortcut_recording,
            capture::finish_capture,
            language::set_language,
            shell::set_pinned,
            shell::set_always_on_top,
            shell::set_ghost,
            shell::fit_ghost,
            shell::shell_ready,
            shell::plan_shell,
            shell::prepare_shell,
            shell::finish_shell,
            minimize::set_minimized,
            reminders::set_reminders,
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
            storage::storage_source_status,
            storage::choose_storage_source,
            storage::save_pending_capture,
            storage::read_pending_captures,
            storage::ack_pending_capture,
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
        ]))
        .setup(move |app| {
            if let Err(error) = desktop_notifications::initialize(app.handle()) {
                eprintln!("Desktop notifications unavailable: {error}");
            }
            let storage = storage::Storage::init(app.handle());
            let ready = storage.is_some();
            app.manage(storage);
            if ready {
                storage::start_watcher(app.handle().clone());
                phone_captures::start_watcher(app.handle().clone());
            }

            // Mac: no Dock icon, live only in the menu bar.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let toggle_ball = MenuItem::with_id(app, "ball", "TodoBall", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "TodoBall", true, None::<&str>)?;
            app.manage(language::LanguageState::new(toggle_ball, quit));
            quit::install(app.handle())?;
            let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;

            TrayIconBuilder::with_id("main-tray")
                .icon(icon)
                .icon_as_template(true) // Mac: follows light/dark menu bar automatically
                .tooltip("TodoBall")
                .show_menu_on_left_click(false) // left click opens the panel, right click shows the menu
                .on_menu_event(|app, event| {
                    match event.id().as_ref() {
                        "quit" => quit::request(app),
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
            reminders::start(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "quick-capture" {
                if matches!(event, WindowEvent::Focused(false)) { capture::window_blurred(window.app_handle()); }
                if matches!(event, WindowEvent::Focused(true)) { capture::window_focused(window.app_handle()); }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    capture::window_close_requested(window.app_handle());
                }
                return;
            }
            if window.label() != "main" { return; }
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close(); // Keep the WebView alive to finish its queued writes.
                quit::request(window.app_handle());
                return;
            }
            if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }) {
                shell::geometry_changed(window.app_handle());
            }
            // Clicking elsewhere closes the panel, unless it's pinned or in ghost mode.
            if let WindowEvent::Focused(false) = event {
                shortcut::set_shortcut_recording(window.app_handle().clone(), false);
                if capture::acknowledged_generation(window.app_handle()).is_none() { shell::blur(window.app_handle()); }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building TodoBall")
        .run(quit::run_event);
}
