use externalize_core::Network;
use serde_json::{Value, json};
use stemproof_verification::{certificate::authenticate, policy, proof_shape::Problem};
const RAW: &[u8] = include_bytes!("../../../fixtures/receipts/a/proof.json");
const TRUST: &str = include_str!("../../../fixtures/trust/validators.toml");

fn reject(raw: &[u8]) -> Problem {
    authenticate(raw, TRUST.as_bytes(), &Network::testnet())
        .err()
        .expect("malformed proof accepted")
}
#[test]
fn reject_before_decoding() {
    let mut proof: Value = serde_json::from_slice(RAW).unwrap();
    proof["ledger"] = json!("invalid");
    let claim = proof["claims"][0].clone();
    proof["claims"] = json!([claim, claim]);
    assert_eq!(reject(proof.to_string().as_bytes()), Problem::Claims);
    proof["claims"] = json!([claim]);
    proof["claims"][0]["events"] = json!(vec!["invalid"; 5]);
    assert_eq!(reject(proof.to_string().as_bytes()), Problem::Limit);
    assert_eq!(reject(&vec![0; (20 << 20) + 1]), Problem::Limit);
    assert_eq!(reject("[".repeat(17).as_bytes()), Problem::Limit);
}
#[test]
fn certificate_contradictions() {
    assert_eq!(reject(&[255]), Problem::Invalid);
    let a: Value = serde_json::from_slice(RAW).unwrap();
    let b: Value =
        serde_json::from_slice(include_bytes!("../../../fixtures/receipts/b/proof.json")).unwrap();
    for field in [
        "ledger",
        "scp",
        "next_scp",
        "next_transactions",
        "results",
        "transactions",
    ] {
        for replacement in [json!("/////w=="), b[field].clone()] {
            let mut v = a.clone();
            v[field] = replacement;
            reject(v.to_string().as_bytes());
        }
    }
    let validators: Vec<_> = TRUST
        .lines()
        .filter(|l| l.trim().starts_with("\"G"))
        .collect();
    let duplicate = TRUST.replace(validators[1], validators[0]);
    assert!(authenticate(RAW, duplicate.as_bytes(), &Network::testnet()).is_err());
    let mut p: Value =
        serde_json::from_slice(include_bytes!("../../../fixtures/trust/policy.json")).unwrap();
    p["protocol"] = json!(31);
    assert!(policy::read(p.to_string().as_bytes(), TRUST.as_bytes()).is_err());
}
