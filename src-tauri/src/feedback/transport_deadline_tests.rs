use super::{client_builder, submit_with, WireResponse};
use serde_json::json;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::thread;
use std::time::{Duration, Instant};

// A loopback-only fake models provider processing before the first response byte.
// The test never calls the production URL or reads application data.
#[test]
fn accepts_a_provider_response_after_ten_seconds_without_resending() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    let id = "b0000000-0000-4000-8000-000000000001";
    let response = json!({"submission_id":id,"status":"accepted","error_code":null}).to_string();
    let server = thread::spawn(move || {
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut stream = loop {
            match listener.accept() {
                Ok((stream, _)) => break stream,
                Err(error) if error.kind() == std::io::ErrorKind::WouldBlock && Instant::now() < deadline => thread::sleep(Duration::from_millis(10)),
                Err(error) => panic!("Fake feedback service did not receive the request: {error}"),
            }
        };
        stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
        stream.set_write_timeout(Some(Duration::from_secs(2))).unwrap();
        let mut request = [0; 4096];
        assert!(stream.read(&mut request).unwrap() > 0);
        thread::sleep(Duration::from_secs(11));
        // Before the fix the client has already timed out; a failed write is expected in that case.
        let _ = write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", response.len(), response);
        assert!(matches!(listener.accept(), Err(error) if error.kind() == std::io::ErrorKind::WouldBlock), "must not retry the request");
    });
    let outcome = tauri::async_runtime::block_on(async {
        // Only the test client permits local HTTP and bypasses host proxy settings.
        let client = client_builder().https_only(false).no_proxy().build().unwrap();
        submit_with(json!({"submission_id":id,"created_at":"2026-11-11T00:00:00.000Z",
            "category":"bug","area":"other","message":"Local timeout test",
            "include_environment":false,"language":"en"}), move |body| async move {
            let response = client.post(endpoint).body(body).send().await.map_err(|_| ())?;
            let status = response.status().as_u16();
            let body = response.bytes().await.map_err(|_| ())?.to_vec();
            Ok(WireResponse { status, content_type: "application/json".into(), body })
        }).await
    });
    server.join().unwrap();
    assert_eq!(outcome.status, "accepted", "a valid response within the total 30-second budget must not be reported as uncertain");
}
