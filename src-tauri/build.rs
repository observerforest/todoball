fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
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
    tauri_build::build()
}
