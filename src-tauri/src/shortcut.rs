use std::sync::{Mutex, atomic::{AtomicBool, AtomicU32, Ordering::SeqCst}};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutEvent, ShortcutState};

#[derive(Default)]
pub struct ShortcutStateData {
    current: Mutex<Option<Shortcut>>,
    active_id: AtomicU32,
    recording: AtomicBool,
}

/// Only replace the working shortcut after the OS accepts the new registration.
#[tauri::command]
pub fn set_shortcut(app: AppHandle, shortcut: String) -> Result<(), String> {
    let next = shortcut.parse::<Shortcut>().map_err(|e| e.to_string())?;
    if !next.mods.intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER) {
        return Err("A Control, Alt or Command/Windows modifier is required".into());
    }
    let state = app.state::<ShortcutStateData>();
    let mut current = state.current.lock().map_err(|e| e.to_string())?;
    if current.as_ref() == Some(&next) { return Ok(()); }
    app.global_shortcut().register(next).map_err(|e| e.to_string())?;
    if let Some(old) = *current {
        if let Err(error) = app.global_shortcut().unregister(old) {
            let _ = app.global_shortcut().unregister(next);
            return Err(error.to_string());
        }
    }
    *current = Some(next);
    state.active_id.store(next.id(), SeqCst);
    Ok(())
}

#[tauri::command]
pub fn set_shortcut_recording(app: AppHandle, recording: bool) {
    app.state::<ShortcutStateData>().recording.store(recording, SeqCst);
}

/// Forward an already registered combination to the recorder instead of toggling the window.
pub fn handle(app: &AppHandle, shortcut: &Shortcut, event: ShortcutEvent) {
    if event.state() != ShortcutState::Pressed { return; }
    let state = app.state::<ShortcutStateData>();
    if state.recording.load(SeqCst) {
        let _ = app.emit("shortcut-recorded", shortcut.into_string());
    } else if state.active_id.load(SeqCst) == shortcut.id() {
        crate::shell::toggle(app);
    }
}
