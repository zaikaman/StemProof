use ed25519_dalek::{Signature, VerifyingKey};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Event {
    review_id: String,
    version_id: String,
    version_number: u32,
    label: String,
    preview_hash: String,
    campaign_label: String,
    campaign_id: Option<String>,
    order_digest: Option<String>,
    edition_digest: Option<String>,
    request_id: String,
    author_name: String,
    note: String,
    decision: String,
    browser_key: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Receipt {
    schema: String,
    event: Event,
    browser_signature: String,
    decision_id: String,
    decided_at: String,
    key_id: String,
    service_signature: String,
}

fn valid(key: &str, sig: &str, fields: &Value) -> bool {
    let Ok(raw) = hex::decode(key) else {
        return false;
    };
    let Ok(key) = VerifyingKey::try_from(raw.as_slice()) else {
        return false;
    };
    let Ok(raw) = hex::decode(sig) else {
        return false;
    };
    let Ok(signature) = Signature::try_from(raw.as_slice()) else {
        return false;
    };
    key.verify_strict(fields.to_string().as_bytes(), &signature)
        .is_ok()
}

/// Trust file is a JSON list of independently enrolled raw Ed25519 public keys.
pub fn check(data: &[u8], keys: &[u8], audio: Option<&[u8]>) -> Result<Value, &'static str> {
    let r: Receipt = serde_json::from_slice(data).map_err(|_| "INVALID_RECEIPT")?;
    let e = &r.event;
    if r.schema != "stemproof/decision/1"
        || !matches!(e.decision.as_str(), "approved" | "changes_requested")
    {
        return Err("INVALID_RECEIPT");
    }
    let event = json!([
        "stemproof/event/1",
        e.review_id,
        e.version_id,
        e.version_number,
        e.label,
        e.preview_hash,
        e.campaign_label,
        e.campaign_id,
        e.order_digest,
        e.edition_digest,
        e.request_id,
        e.author_name,
        e.note,
        e.decision,
        e.browser_key
    ]);
    let signed = json!([
        r.schema,
        event,
        r.browser_signature,
        r.decision_id,
        r.decided_at,
        r.key_id
    ]);
    let keys: Vec<String> = if keys.is_empty() {
        vec![]
    } else {
        serde_json::from_slice(keys).map_err(|_| "INVALID_TRUST")?
    };
    let trusted = keys.iter().find(|key| {
        hex::decode(key)
            .is_ok_and(|raw| raw.len() == 32 && hex::encode(Sha256::digest(raw)) == r.key_id)
    });
    let status = |pass| if pass { "pass" } else { "fail" };
    let browser = status(valid(&e.browser_key, &r.browser_signature, &event));
    let service = trusted.map_or("unknown", |k| {
        status(valid(k, &r.service_signature, &signed))
    });
    let audio = audio.map_or("unknown", |wav| {
        status(hex::encode(Sha256::digest(wav)) == e.preview_hash)
    });
    let results = [browser, service, audio];
    let overall = if results.contains(&"fail") {
        "fail"
    } else if results.contains(&"unknown") {
        "unknown"
    } else {
        "pass"
    };
    Ok(
        json!({"overall":overall,"browser":browser,"service":service,"audio":audio,"license":"unchecked","keyId":r.key_id,"decidedAt":r.decided_at,"event":serde_json::from_slice::<Value>(data).map_err(|_|"INVALID_RECEIPT")?["event"]}),
    )
}
