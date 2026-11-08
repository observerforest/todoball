fn main() {
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        cc::Build::new()
            .files(["src/apple_reminders/native.m", "src/apple_reminders/policy.m"])
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("float_todo_apple_reminders");
        println!("cargo:rustc-link-lib=framework=Foundation");
        println!("cargo:rustc-link-lib=framework=EventKit");
        println!("cargo:rerun-if-changed=src/apple_reminders/native.h");
        println!("cargo:rerun-if-changed=src/apple_reminders/policy.h");
    }
    tauri_build::build()
}
