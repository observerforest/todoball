mod domain;
mod paths;
mod protocol;
mod protocol_response;
mod protocol_version;
mod store;
mod startup_instructions;
mod time;
mod tools;
mod transport;

#[path = "../../../src-tauri/src/protocol_lock.rs"]
mod protocol_lock;

#[tokio::main(flavor = "current_thread")]
async fn main() {
    if let Err(error) = transport::run().await {
        eprintln!("TodoBall MCP: {error}");
        std::process::exit(1);
    }
}
