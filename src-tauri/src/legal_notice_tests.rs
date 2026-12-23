use super::{append_chunk, decode, request, valid_response, MAX_BYTES};
use serde_json::json;

#[test]
fn only_eight_bodyless_requests_can_be_built_without_sending() {
    for document in ["privacy", "rights", "services", "terms"] {
        for language in ["zh", "en"] {
            let req = request(document, language).unwrap().build().unwrap();
            assert_eq!(req.method(), reqwest::Method::GET);
            assert_eq!(req.url().as_str(), format!("https://todoball.com/legal/{document}.{language}.json"));
            assert_eq!(req.headers()[reqwest::header::ACCEPT], "application/json");
            assert!(req.body().is_none());
            assert!(req.headers().get(reqwest::header::AUTHORIZATION).is_none());
            assert!(req.headers().get(reqwest::header::COOKIE).is_none());
            assert!(req.headers().get(reqwest::header::REFERER).is_none());
        }
    }
    for (id, lang) in [
        ("updates", "en"), ("license", "zh"), ("../terms", "en"),
        ("privacy", "en?x"), ("https://example.invalid", "zh"), ("terms", ""),
    ] {
        assert!(request(id, lang).is_err());
    }
}

#[test]
fn refuse_redirects_wrong_types_and_oversize_or_chunked_bodies_over_budget() {
    let json = "application/json; charset=utf-8";
    assert!(valid_response(200, json, None));
    assert!(valid_response(200, "application/json", Some(MAX_BYTES as u64)));
    for status in [204, 206, 301, 302, 307, 404, 503] {
        assert!(!valid_response(status, json, None));
    }
    assert!(!valid_response(200, "text/html", None));
    assert!(!valid_response(200, json, Some(MAX_BYTES as u64 + 1)));
    let mut body = vec![0; MAX_BYTES - 1];
    assert!(append_chunk(&mut body, &[0]).is_ok());
    assert!(append_chunk(&mut body, &[1]).is_err());
    assert_eq!(body.len(), MAX_BYTES);
}

#[test]
fn only_complete_strict_notice_objects_with_real_dates_are_accepted() {
    let sample = json!({
        "version": "2028-02-29", "important": true, "title": "Sample", "summary": "Text",
        "sections": [{"title": "A", "paragraphs": ["<p>text</p>"]}, {"title": "B", "items": ["one"]}]
    });
    let parsed = decode(sample.to_string().as_bytes()).unwrap();
    assert_eq!(serde_json::to_value(parsed).unwrap(), sample);
    for (key, invalid) in [
        ("version", json!("2027-02-29")), ("version", json!("2027-2-01")),
        ("important", json!("true")), ("title", json!("  ")), ("url", json!("extra")),
        ("summary", json!("x".repeat(4097))), ("sections", json!([])),
        ("sections", json!([{"title":"A","items":[]}])),
        ("sections", json!([{"title":"A","paragraphs":[null]}])),
        ("sections", json!([{"title":"A","items":["one"],"paragraphs":["two"]}])),
        ("sections", json!([{"title":"A","items":["one"],"url":"extra"}])),
    ] {
        let mut bad = sample.clone();
        bad[key] = invalid;
        assert!(decode(bad.to_string().as_bytes()).is_err());
    }
    assert!(decode(b"{").is_err());
    assert!(decode(&vec![b' '; MAX_BYTES + 1]).is_err());
}

#[test]
fn all_exported_notices_follow_the_native_contract() {
    for data in [
        include_str!("../../docs/legal/privacy.zh.json"),
        include_str!("../../docs/legal/privacy.en.json"),
        include_str!("../../docs/legal/rights.zh.json"),
        include_str!("../../docs/legal/rights.en.json"),
        include_str!("../../docs/legal/services.zh.json"),
        include_str!("../../docs/legal/services.en.json"),
        include_str!("../../docs/legal/terms.zh.json"),
        include_str!("../../docs/legal/terms.en.json"),
    ] {
        assert!(decode(data.as_bytes()).is_ok());
    }
}
