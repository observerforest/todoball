fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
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
    }
    tauri_build::build()
}
