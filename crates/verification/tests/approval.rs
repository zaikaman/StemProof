use ed25519_dalek::{Signer, SigningKey};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use stemproof_verification::approval;

fn key(seed: u8) -> SigningKey {
    SigningKey::from_bytes(&[seed; 32])
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn receipt(decision: &str, browser: &SigningKey, service: &SigningKey) -> (Value, String) {
    let browser_key = hex(browser.verifying_key().as_bytes());
    let event = json!([
        "stemproof/event/1",
        "review-1",
        "version-1",
        2,
        "Master",
        hex(&Sha256::digest(b"preview")),
        "Campaign",
        "11".repeat(32),
        "22".repeat(32),
        "33".repeat(32),
        "request-1",
        "Editor",
        "Looks good",
        decision,
        browser_key,
    ]);
    let browser_signature = hex(&browser.sign(event.to_string().as_bytes()).to_bytes());
    let service_key = service.verifying_key();
    let key_id = hex(&Sha256::digest(service_key.as_bytes()));
    let signed = json!([
        "stemproof/decision/1",
        event,
        browser_signature,
        "decision-1",
        "2026-12-22T00:00:00Z",
        key_id,
    ]);
    let service_signature = hex(&service.sign(signed.to_string().as_bytes()).to_bytes());
    let body = json!({
        "schema": "stemproof/decision/1",
        "event": {
            "reviewId": "review-1",
            "versionId": "version-1",
            "versionNumber": 2,
            "label": "Master",
            "previewHash": hex(&Sha256::digest(b"preview")),
            "campaignLabel": "Campaign",
            "campaignId": "11".repeat(32),
            "orderDigest": "22".repeat(32),
            "editionDigest": "33".repeat(32),
            "requestId": "request-1",
            "authorName": "Editor",
            "note": "Looks good",
            "decision": decision,
            "browserKey": browser_key,
        },
        "browserSignature": browser_signature,
        "decisionId": "decision-1",
        "decidedAt": "2026-12-22T00:00:00Z",
        "keyId": key_id,
        "serviceSignature": service_signature,
    });
    (body, hex(service.verifying_key().as_bytes()))
}

#[test]
fn decision_passes_only_with_trusted_service_matching_audio_and_browser() {
    let browser = key(1);
    let service = key(2);
    let (body, service_key) = receipt("approved", &browser, &service);
    let keys = serde_json::to_vec(&json!([service_key])).unwrap();
    let audio = b"preview";

    let result = approval::check(body.to_string().as_bytes(), &keys, Some(audio)).unwrap();
    assert_eq!(result["overall"], "pass");
    assert_eq!(result["browser"], "pass");
    assert_eq!(result["service"], "pass");
    assert_eq!(result["audio"], "pass");
    assert_eq!(result["license"], "unchecked");
    assert_eq!(result["decisionId"], Value::Null);

    // Without audio the audio component is unknown, so the overall is unknown.
    let result = approval::check(body.to_string().as_bytes(), &keys, None).unwrap();
    assert_eq!(result["overall"], "unknown");
    assert_eq!(result["audio"], "unknown");

    // Without trusted keys the service signature is unknown.
    let result = approval::check(body.to_string().as_bytes(), &[], Some(audio)).unwrap();
    assert_eq!(result["overall"], "unknown");
    assert_eq!(result["service"], "unknown");

    // Audio that does not match the preview hash fails.
    let result = approval::check(body.to_string().as_bytes(), &keys, Some(b"other")).unwrap();
    assert_eq!(result["overall"], "fail");
    assert_eq!(result["audio"], "fail");

    // An untrusted service key is unknown even when its own signature is valid.
    let other = key(3);
    let other_keys = serde_json::to_vec(&json!([hex(other.verifying_key().as_bytes())])).unwrap();
    let result = approval::check(body.to_string().as_bytes(), &other_keys, Some(audio)).unwrap();
    assert_eq!(result["overall"], "unknown");
    assert_eq!(result["service"], "unknown");

    // A positive decision field passes browser verification too.
    let (changed, _) = receipt("changes_requested", &browser, &service);
    let result = approval::check(changed.to_string().as_bytes(), &keys, Some(audio)).unwrap();
    assert_eq!(result["overall"], "pass");
}

#[test]
fn tampering_signatures_or_receipt_fields_fails_closed() {
    let browser = key(1);
    let service = key(2);
    let (mut body, service_key) = receipt("approved", &browser, &service);
    let keys = serde_json::to_vec(&json!([service_key])).unwrap();

    // Altering the signed event through the browser signature failure path.
    body["event"]["note"] = json!("changed");
    let result = approval::check(body.to_string().as_bytes(), &keys, None).unwrap();
    assert_eq!(result["browser"], "fail");
    assert_eq!(result["overall"], "fail");

    // Invalid browser signature hex/size is a fail, not a parse error.
    let (mut body, _) = receipt("approved", &browser, &service);
    body["browserSignature"] = json!("zz");
    let result = approval::check(body.to_string().as_bytes(), &keys, None).unwrap();
    assert_eq!(result["browser"], "fail");
    body["browserSignature"] = json!("00");
    let result = approval::check(body.to_string().as_bytes(), &keys, None).unwrap();
    assert_eq!(result["browser"], "fail");

    // Invalid browser keys with bad hex or an invalid curve point fail closed.
    for bad in [json!("zz"), json!("00".repeat(16)), json!("00".repeat(32))] {
        let (mut body, _) = receipt("approved", &browser, &service);
        body["event"]["browserKey"] = bad;
        let result = approval::check(body.to_string().as_bytes(), &keys, None).unwrap();
        assert_eq!(result["browser"], "fail");
    }

    // Invalid service signature.
    let (mut body, _) = receipt("approved", &browser, &service);
    body["serviceSignature"] = json!("zz");
    assert_eq!(
        approval::check(body.to_string().as_bytes(), &keys, None).unwrap()["service"],
        "fail"
    );
    body["serviceSignature"] = json!("00".repeat(64));
    let result = approval::check(body.to_string().as_bytes(), &keys, None).unwrap();
    assert_eq!(result["service"], "fail");
    assert_eq!(result["overall"], "fail");

    // Invalid trust key JSON, invalid key hex, invalid key size.
    let (body, _) = receipt("approved", &browser, &service);
    assert_eq!(
        approval::check(body.to_string().as_bytes(), b"{}", None).unwrap_err(),
        "INVALID_TRUST"
    );
    for bad in [json!(["zz"]), json!(["00"])] {
        let keys = serde_json::to_vec(&bad).unwrap();
        let result = approval::check(body.to_string().as_bytes(), &keys, None).unwrap();
        assert_eq!(result["service"], "unknown");
    }
    let null_keys = serde_json::to_vec(&json!([null])).unwrap();
    assert_eq!(
        approval::check(body.to_string().as_bytes(), &null_keys, None).unwrap_err(),
        "INVALID_TRUST"
    );

    // Malformed or unsupported receipts are rejected.
    assert_eq!(
        approval::check(b"{}", &keys, None).unwrap_err(),
        "INVALID_RECEIPT"
    );
    let (mut body, _) = receipt("approved", &browser, &service);
    body["schema"] = json!("stemproof/decision/2");
    assert_eq!(
        approval::check(body.to_string().as_bytes(), &keys, None).unwrap_err(),
        "INVALID_RECEIPT"
    );
    let (mut body, _) = receipt("approved", &browser, &service);
    body["event"]["decision"] = json!("maybe");
    assert_eq!(
        approval::check(body.to_string().as_bytes(), &keys, None).unwrap_err(),
        "INVALID_RECEIPT"
    );
}
