//! Pending alarm scheduling is separate from platform delivery and page state.
mod queue;
pub use queue::Reminder;

use crate::{desktop_notifications, language};
use queue::{Outcome, Queue};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Default)]
pub struct Reminders(Mutex<Queue>);

#[tauri::command]
pub fn set_reminders(app: AppHandle, list: Vec<Reminder>) {
    if let Ok(mut queue) = app.state::<Reminders>().0.lock() {
        queue.replace(list);
    }
}

fn now_ms() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64).unwrap_or(0)
}

fn outcome(result: &Result<(), String>) -> Outcome {
    match result {
        Ok(()) => Outcome::Accepted,
        // Exceptions and an absent callback cannot prove whether add succeeded.
        Err(error) if matches!(error.as_str(), "notification_send_timeout" | "notification_native_error") => Outcome::Unknown,
        Err(_) => Outcome::Rejected,
    }
}

/// Run independently of webview throttling. The OS callback is awaited without
/// holding the queue lock, so cancel/reschedule commands remain responsive.
pub fn start(app: AppHandle) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let state = app.state::<Reminders>();
        let attempts = match state.0.lock() {
            Ok(mut queue) => queue.due(now_ms()),
            Err(_) => continue,
        };
        for attempt in attempts {
            if !state.0.lock().is_ok_and(|queue| queue.is_current(&attempt)) { continue; }
            let reminder = &attempt.reminder;
            let result = desktop_notifications::send(
                &app, &format!("{}:{}", reminder.id, reminder.at),
                app.state::<language::LanguageState>().reminder_title(), &reminder.text,
            );
            if let Err(error) = &result {
                // No task text or user data in diagnostics.
                eprintln!("Desktop reminder was not confirmed: {error}");
            }
            if let Ok(mut queue) = state.0.lock() {
                queue.complete(&attempt, outcome(&result), now_ms());
            }
        }
        let receipts = match state.0.lock() {
            Ok(queue) => queue.receipts(),
            Err(_) => continue,
        };
        for receipt in receipts {
            let _ = app.emit("reminder-accepted", receipt);
        }
    });
}
