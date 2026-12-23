fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/legacy_inbox.m");
        cc::Build::new().file("src/legacy_inbox.m").flag("-fobjc-arc").flag("-fblocks").compile("todoball_inbox");
        println!("cargo:rerun-if-changed=src/quit/macos.m");
        cc::Build::new().file("src/quit/macos.m").flag("-fobjc-arc").flag("-fblocks").compile("todoball_quit");
        cc::Build::new()
            .files(["src/capture/native.m", "src/capture/presentation.m"])
            .flag("-fobjc-arc")
            .compile("todoball_capture");
        println!("cargo:rustc-link-lib=framework=AppKit");
        println!("cargo:rerun-if-changed=src/capture/native.h");
        println!("cargo:rerun-if-changed=src/capture/presentation.h");
        cc::Build::new()
            .files(["src/apple_reminders/native.m", "src/apple_reminders/policy.m"])
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("todoball_apple_reminders");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=EventKit");
        println!("cargo:rerun-if-changed=src/apple_reminders/native.h");
        println!("cargo:rerun-if-changed=src/apple_reminders/native.m");
        println!("cargo:rerun-if-changed=src/apple_reminders/policy.m");
        println!("cargo:rerun-if-changed=src/apple_reminders/reminder_lookup.h");
        println!("cargo:rerun-if-changed=src/apple_reminders/policy.h");
        cc::Build::new()
            .files([
                "src/notification_settings/native.m",
                "src/notification_settings/service.m",
                "src/notification_settings/completion.m",
            ])
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("todoball_notification_settings");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        println!("cargo:rerun-if-changed=src/notification_settings/native.h");
        println!("cargo:rerun-if-changed=src/notification_settings/service.h");
        println!("cargo:rerun-if-changed=src/notification_settings/completion.h");
        cc::Build::new()
            .files([
                "src/desktop_notifications/native.m",
                "src/desktop_notifications/service.m",
                "src/desktop_notifications/delegate.m",
            ])
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("todoball_desktop_notifications");
        println!("cargo:rerun-if-changed=src/desktop_notifications/native.h");
        println!("cargo:rerun-if-changed=src/desktop_notifications/service.h");
        println!("cargo:rerun-if-changed=src/desktop_notifications/delegate.h");
    }
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        println!("cargo:rerun-if-changed=src/quit/windows.c");
        cc::Build::new().file("src/quit/windows.c").flag_if_supported("/utf-8").compile("todoball_quit");
        println!("cargo:rustc-link-lib=comctl32");
    }
    tauri_build::build()
}
