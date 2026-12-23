mod display_home;
mod domain;
mod install;
mod paths;
mod protocol;
mod protocol_response;
mod protocol_version;
mod store;
mod startup_instructions;
mod task_document;
mod time;
mod tools;
mod transport;

#[path = "../../../src-tauri/src/protocol_lock.rs"]
mod protocol_lock;
#[cfg(target_os = "macos")]
#[path = "../../../src-tauri/src/storage_source.rs"]
mod storage_source;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    if let Some(code) = install::dispatch() { std::process::exit(code); }
    if let Err(error) = transport::run().await {
        eprintln!("TodoBall MCP: {error}");
        std::process::exit(1);
    }
}
