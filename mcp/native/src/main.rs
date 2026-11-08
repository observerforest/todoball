mod domain;
mod paths;
mod protocol;
mod store;
mod time;
mod tools;
mod transport;

#[path = "../../../src-tauri/src/protocol_lock.rs"]
mod protocol_lock;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    if let Err(error) = transport::run().await {
        eprintln!("Float Todo MCP: {error}");
        std::process::exit(1);
    }
}
