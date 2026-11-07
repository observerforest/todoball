mod ball;
mod storage;

use std::sync::atomic::{AtomicBool, Ordering::SeqCst};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Deserialize;
use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, WebviewWindow, WindowEvent,
};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_positioner::{Position, WindowExt};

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

/// Every 10 seconds: fire a system notification for each reminder that is due,
/// and tell the panel so it marks that item as reminded.
fn start_reminder_loop(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(10));
        let due: Vec<Reminder> = {
            let state = app.state::<Reminders>();
            let Ok(mut l) = state.0.lock() else { continue };
            let now = now_ms();
            let (due, keep) = l.drain(..).partition(|r| r.at <= now);
            *l = keep;
            due
        };
        for r in due {
            let _ = app
                .notification()
                .builder()
                .title("待办提醒")
                .body(&r.text)
                .sound("default")
                .show();
            let _ = app.emit("reminder-fired", r.id);
        }
    });
}

/// Shared state between the tray, the shortcut and the panel.
#[derive(Default)]
struct PanelState {
    /// Pinned: the panel stays open when you click elsewhere.
    pinned: AtomicBool,
    /// Ghost: the panel is faint and mouse clicks pass through it.
    ghost: AtomicBool,
    /// Whether the tray icon has been clicked at least once (so its position is known).
    tray_known: AtomicBool,
    /// When the panel last auto-hid, to avoid the "blur hides, tray click reopens" flicker.
    last_auto_hide: Mutex<Option<Instant>>,
}

fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window("main")
}

fn set_ghost_inner(app: &AppHandle, ghost: bool) {
    let state = app.state::<PanelState>();
    state.ghost.store(ghost, SeqCst);
    if let Some(w) = main_window(app) {
        let _ = w.set_ignore_cursor_events(ghost);
    }
    let _ = app.emit("ghost-changed", ghost);
}

/// Where the panel was opened from, which decides where it appears.
#[derive(Clone, Copy)]
enum Anchor {
    Tray,
    Ball,
}

/// Shortcut: open next to the ball if it's showing, otherwise under the menu bar icon.
fn default_anchor(app: &AppHandle) -> Anchor {
    if ball::is_shown(app) { Anchor::Ball } else { Anchor::Tray }
}

fn show_panel(app: &AppHandle, anchor: Anchor) {
    let Some(w) = main_window(app) else { return };
    let state = app.state::<PanelState>();
    // Only re-position when it isn't pinned (a pinned panel stays where you dragged it).
    if !state.pinned.load(SeqCst) {
        if let Anchor::Ball = anchor {
            if let Some(pos) = ball::panel_position(app, &w) {
                let _ = w.set_position(pos);
                let _ = w.show();
                let _ = w.set_focus();
                return;
            }
        }
        let pos = if state.tray_known.load(SeqCst) {
            if cfg!(target_os = "macos") {
                Position::TrayBottomCenter // menu bar is at the top
            } else {
                Position::TrayCenter // Windows tray is at the bottom
            }
        } else {
            Position::TopRight
        };
        let _ = w.move_window(pos);
    }
    let _ = w.show();
    let _ = w.set_focus();
}

fn hide_panel(app: &AppHandle) {
    if let Some(w) = main_window(app) {
        let _ = w.hide();
    }
}

/// Tray click / ball click / shortcut: leave ghost mode if in it, otherwise toggle open/closed.
fn toggle_panel(app: &AppHandle, anchor: Anchor) {
    let state = app.state::<PanelState>();
    if state.ghost.load(SeqCst) {
        set_ghost_inner(app, false);
        show_panel(app, anchor);
        return;
    }
    let recently_hid = state
        .last_auto_hide
        .lock()
        .ok()
        .and_then(|t| *t)
        .map(|t| t.elapsed() < Duration::from_millis(250))
        .unwrap_or(false);
    if recently_hid {
        // The click that blurred the panel was this same tray click — keep it closed.
        return;
    }
    let visible = main_window(app)
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    if visible {
        hide_panel(app);
    } else {
        show_panel(app, anchor);
    }
}

#[tauri::command]
fn ball_clicked(app: AppHandle) {
    toggle_panel(&app, Anchor::Ball);
}

#[tauri::command]
fn set_pinned(app: AppHandle, pinned: bool) {
    app.state::<PanelState>().pinned.store(pinned, SeqCst);
}

#[tauri::command]
fn set_ghost(app: AppHandle, ghost: bool) {
    set_ghost_inner(&app, ghost);
}

#[tauri::command]
fn hide(app: AppHandle) {
    hide_panel(&app);
}

pub fn run() {
    // Option+Shift+T on Mac, Alt+Shift+T on Windows.
    let shortcut = Shortcut::new(Some(Modifiers::ALT | Modifiers::SHIFT), Code::KeyT);

    tauri::Builder::default()
        .manage(PanelState::default())
        .manage(Reminders::default())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_positioner::init())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(move |app, sc, event| {
                    if sc == &shortcut && event.state() == ShortcutState::Pressed {
                        toggle_panel(app, default_anchor(app));
                    }
                })
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            set_pinned,
            set_ghost,
            hide,
            set_reminders,
            ball_clicked,
            ball::ball_default_position,
            storage::storage_info,
            storage::read_text,
            storage::write_data,
            storage::consume_inbox
        ])
        .setup(move |app| {
            app.manage(storage::Storage::init(app.handle()));
            storage::start_watcher(app.handle().clone());

            // Mac: no Dock icon, live only in the menu bar.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            ball::init(app.handle());

            let toggle_ball = MenuItem::with_id(app, "ball", "显示 / 隐藏悬浮球", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出 Float Todo", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&toggle_ball, &quit])?;
            let icon = Image::from_bytes(include_bytes!("../icons/tray.png"))?;

            TrayIconBuilder::with_id("main-tray")
                .icon(icon)
                .icon_as_template(true) // Mac: follows light/dark menu bar automatically
                .tooltip("Float Todo")
                .menu(&menu)
                .show_menu_on_left_click(false) // left click opens the panel, right click shows the menu
                .on_menu_event(|app, event| {
                    match event.id().as_ref() {
                        "quit" => app.exit(0),
                        "ball" => ball::toggle_visible(app),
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
                        app.state::<PanelState>().tray_known.store(true, SeqCst);
                        toggle_panel(app, Anchor::Tray);
                    }
                })
                .build(app)?;

            app.global_shortcut().register(shortcut)?;
            start_reminder_loop(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Clicking elsewhere closes the panel, unless it's pinned or in ghost mode.
            if let WindowEvent::Focused(false) = event {
                if window.label() != "main" {
                    return;
                }
                let app = window.app_handle();
                let state = app.state::<PanelState>();
                if !state.pinned.load(SeqCst) && !state.ghost.load(SeqCst) {
                    let _ = window.hide();
                    if let Ok(mut t) = state.last_auto_hide.lock() {
                        *t = Some(Instant::now());
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Float Todo");
}
