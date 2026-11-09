use std::sync::{Mutex, atomic::{AtomicBool, Ordering::SeqCst}};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Modifiers, Shortcut, ShortcutEvent, ShortcutState};

#[derive(Default)]
pub struct ShortcutStateData {
    current: Mutex<Bindings>,
    recording: AtomicBool,
}

#[derive(Clone, Copy, Debug, PartialEq)]
enum Action { Toggle, Capture }

impl Action {
    fn parse(value: Option<&str>) -> Result<Self, String> {
        match value {
            None | Some("toggle") => Ok(Self::Toggle),
            Some("capture") => Ok(Self::Capture),
            _ => Err("Unknown shortcut action".into()),
        }
    }
}

#[derive(Default)]
struct Bindings { toggle: Option<Shortcut>, capture: Option<Shortcut> }

impl Bindings {
    fn action(&self, shortcut: &Shortcut) -> Option<Action> {
        if self.toggle.as_ref() == Some(shortcut) { Some(Action::Toggle) }
        else if self.capture.as_ref() == Some(shortcut) { Some(Action::Capture) }
        else { None }
    }

    fn replace(&mut self, action: Action, next: Shortcut,
        register: impl Fn(Shortcut) -> Result<(), String>, unregister: impl Fn(Shortcut) -> Result<(), String>) -> Result<(), String> {
        let (current, other) = match action {
            Action::Toggle => (&mut self.toggle, &self.capture),
            Action::Capture => (&mut self.capture, &self.toggle),
        };
        if other.as_ref() == Some(&next) { return Err("Shortcut is already used by another TodoBall action".into()); }
        if current.as_ref() == Some(&next) { return Ok(()); }
        register(next)?;
        if let Some(old) = *current {
            if let Err(error) = unregister(old) {
                let _ = unregister(next);
                return Err(error);
            }
        }
        *current = Some(next);
        Ok(())
    }
}

/// Only replace the working shortcut after the OS accepts the new registration.
#[tauri::command]
pub fn set_shortcut(app: AppHandle, shortcut: String, action: Option<String>) -> Result<(), String> {
    let action = Action::parse(action.as_deref())?;
    let next = shortcut.parse::<Shortcut>().map_err(|e| e.to_string())?;
    if !next.mods.intersects(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER) {
        return Err("A Control, Alt or Command/Windows modifier is required".into());
    }
    let state = app.state::<ShortcutStateData>();
    let mut current = state.current.lock().map_err(|e| e.to_string())?;
    current.replace(action, next,
        |value| app.global_shortcut().register(value).map_err(|e| e.to_string()),
        |value| app.global_shortcut().unregister(value).map_err(|e| e.to_string()))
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
    } else {
        let action = state.current.lock().ok().and_then(|current| current.action(shortcut));
        match action {
            Some(Action::Toggle) => crate::shell::toggle(app),
            Some(Action::Capture) => crate::capture::request(app),
            None => {},
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn key(value: &str) -> Shortcut { value.parse().unwrap() }

    #[test]
    fn optional_action_preserves_legacy_calls_and_rejects_unknown_actions() {
        assert_eq!(Action::parse(None).unwrap(), Action::Toggle);
        assert_eq!(Action::parse(Some("capture")).unwrap(), Action::Capture);
        assert!(Action::parse(Some("other")).is_err());
    }

    #[test]
    fn both_actions_work_without_allowing_an_internal_conflict() {
        let mut bindings = Bindings::default();
        let toggle = key("Alt+Shift+KeyT");
        let capture = key("Alt+Shift+KeyN");
        bindings.replace(Action::Toggle, toggle, |_| Ok(()), |_| Ok(())).unwrap();
        bindings.replace(Action::Capture, capture, |_| Ok(()), |_| Ok(())).unwrap();
        assert_eq!(bindings.action(&toggle), Some(Action::Toggle));
        assert_eq!(bindings.action(&capture), Some(Action::Capture));
        assert!(bindings.replace(Action::Capture, toggle, |_| panic!("must reject before OS registration"), |_| Ok(())).is_err());
        assert_eq!(bindings.capture, Some(capture));
    }

    #[test]
    fn failed_registration_or_old_unregistration_keeps_the_working_binding() {
        let mut bindings = Bindings::default();
        let old = key("Alt+Shift+KeyN");
        let next = key("Control+Alt+KeyN");
        bindings.replace(Action::Capture, old, |_| Ok(()), |_| Ok(())).unwrap();
        assert!(bindings.replace(Action::Capture, next, |_| Err("occupied".into()), |_| panic!("do not unregister working shortcut")).is_err());
        assert_eq!(bindings.capture, Some(old));
        let removed = RefCell::new(Vec::new());
        assert!(bindings.replace(Action::Capture, next, |_| Ok(()), |value| {
            removed.borrow_mut().push(value);
            if value == old { Err("unregister failed".into()) } else { Ok(()) }
        }).is_err());
        assert_eq!(*removed.borrow(), vec![old, next]);
        assert_eq!(bindings.capture, Some(old));
    }
}
