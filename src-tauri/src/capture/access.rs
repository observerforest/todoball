//! The input-only webview receives no plugin capabilities or unrelated app commands.
pub fn command_allowed(label: &str, command: &str) -> bool {
    match label {
        "main" => true,
        "quick-capture" => matches!(command, "read_text" | "save_pending_capture" | "write_data_if_unchanged" | "finish_capture" | "finish_quit"),
        _ => false,
    }
}

pub fn read_allowed(label: &str, name: &str) -> bool {
    label == "main" || label == "quick-capture" && name == crate::storage::DATA_FILE
}

/// Reject unrelated application commands before their generated handlers run.
/// Plugin commands are independently denied by Tauri's ACL: this window has no capability.
pub fn guard(handler: impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static)
    -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    move |invoke| {
        if !command_allowed(invoke.message.webview_ref().label(), invoke.message.command()) {
            invoke.resolver.reject("capture_command_not_allowed");
            return true;
        }
        handler(invoke)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn independent_capture_can_only_read_save_and_report_its_own_state() {
        for command in ["read_text", "save_pending_capture", "write_data_if_unchanged", "finish_capture", "finish_quit"] {
            assert!(command_allowed("quick-capture", command));
        }
        for command in ["storage_source_status", "choose_storage_source", "read_pending_captures", "ack_pending_capture", "launch_at_login_status", "set_launch_at_login", "get_legal_notice", "updater_install", "write_protocol", "set_reminders", "request_desktop_notification_permission", "submit_feedback", "apple_reminders_connect", "update_quit_timeout", "plugin:process|restart", "plugin:event|emit_to", "plugin:window|set_focus", "unknown"] {
            assert!(!command_allowed("quick-capture", command));
        }
        assert!(command_allowed("main", "updater_install"));
        assert!(!command_allowed("unknown", "read_text"));
    }
    #[test]
    fn capture_reads_items_without_access_to_protocol_or_inbox() {
        assert!(read_allowed("quick-capture", "todos.json"));
        assert!(read_allowed("main", "inbox.txt"));
        for name in ["inbox.txt", "protocol.json", "TodoBall.txt", "../todos.json", "other"] {
            assert!(!read_allowed("quick-capture", name));
        }
        assert!(!read_allowed("unknown", "todos.json"));
    }
}
