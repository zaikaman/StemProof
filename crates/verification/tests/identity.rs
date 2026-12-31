use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use stemproof_package::{evidence::Evidence, manifest::Manifest, riff, signatures};
use stemproof_verification::{brief::Brief, identity, policy};

const POLICY: &[u8] = include_bytes!("../../../fixtures/trust/policy.json");
const VALIDATORS: &[u8] = include_bytes!("../../../fixtures/trust/validators.toml");
const BRIEF: &[u8] = include_bytes!("../../../fixtures/briefs/a.json");

fn manifest() -> Manifest {
    let wav = std::fs::read("../../fixtures/masters/a.wav").unwrap();
    let (_, chunk) = riff::read(&wav).unwrap();
    Manifest::decode(Evidence::parse(chunk.unwrap()).unwrap().manifest).unwrap()
}

fn snapshot() -> Value {
    serde_json::from_slice(POLICY).unwrap()
}

fn recognize(m: &Manifest, snapshot: &Value) -> Vec<Value> {
    let p = policy::read(&serde_json::to_vec(snapshot).unwrap(), VALIDATORS).unwrap();
    identity::check(m, Some(&p))
        .into_iter()
        .map(|f| json!(f))
        .collect()
}

#[test]
fn three_musicians_and_an_editor_have_independent_roles() {
    let m = manifest();
    let mut p = snapshot();
    let known = recognize(&m, &p);
    assert_eq!(known.len(), 4);
    assert!(known.iter().all(|x| x["status"] == "pass"));
    // One person can be a musician and an editor, without inheriting either role.
    p["signers"][3]["participantId"] = p["signers"][0]["participantId"].clone();
    assert!(recognize(&m, &p).iter().all(|x| x["status"] == "pass"));
    let editor = p["signers"][3]["publicKey"].take();
    p["signers"][3]["publicKey"] = p["signers"][0]["publicKey"].take();
    p["signers"][0]["publicKey"] = editor;
    let wrong = recognize(&m, &p);
    assert_eq!(
        wrong
            .iter()
            .filter(|f| f["reason"] == "WALLET_VERIFIED")
            .count(),
        2
    );
    for key in [m.purchase.items[0].musician, m.edition.editor] {
        assert!(
            wrong
                .iter()
                .any(|f| f["status"] == "pass" && f["actual"] == json!(key))
        );
    }
}

#[test]
fn a_single_trusted_musician_cannot_fill_two_slots() {
    let mut m = manifest();
    m.purchase.items[1].musician = m.purchase.items[0].musician;
    m.purchase.items[1].payee = m.purchase.items[0].payee;
    let rows = recognize(&m, &snapshot());
    for code in ["DUPLICATE_MUSICIAN", "DUPLICATE_PAYOUT"] {
        assert!(
            rows.iter()
                .any(|f| f["target"] == "slot:1" && f["status"] == "fail" && f["reason"] == code)
        );
    }
}

#[test]
fn self_owned_slot_does_not_mark_distinct_musicians_as_duplicates() {
    let mut m = manifest();
    m.purchase.items[0].payee = m.purchase.payer.into();
    let rows = recognize(&m, &snapshot());
    assert!(!rows.iter().any(|f| {
        f["status"] == "fail"
            && (f["reason"] == "DUPLICATE_MUSICIAN" || f["reason"] == "DUPLICATE_PAYOUT")
    }));
}

#[test]
fn rotating_a_key_does_not_break_the_saved_signatures() {
    let m = manifest();
    let mut p = snapshot();
    let fresh = ed25519_dalek::SigningKey::from_bytes(&[17; 32]).verifying_key();
    p["signers"][1]["publicKey"] = json!(hex::encode(fresh.as_bytes()));
    let findings = recognize(&m, &p);
    assert_eq!(findings.iter().filter(|f| f["status"] == "pass").count(), 4);
    assert!(
        findings.iter().any(|f| f["reason"] == "WALLET_VERIFIED"
            && f["actual"] == json!(m.purchase.items[1].musician))
    );
    signatures::verify_standing_grants(&m.purchase).unwrap();
    m.edition.verify(&m.purchase).unwrap();
    let missing = identity::check(&m, None);
    for key in [m.purchase.items[2].musician, m.edition.editor] {
        assert!(
            missing
                .iter()
                .any(|f| json!(f)["actual"] == json!(key) && json!(f)["status"] == "unknown")
        );
    }
}

#[test]
fn known_key_with_wrong_destination_is_a_contradiction() {
    let m = manifest();
    let mut p = snapshot();
    p["signers"][0]["payout"] = json!(m.purchase.payer);
    let result = recognize(&m, &p);
    assert!(result.iter().any(|f| f["reason"] == "PAYOUT_MISMATCH"
        && f["status"] == "fail"
        && f["expected"] == json!(m.purchase.payer)
        && f["actual"] == json!(m.purchase.items[0].payee)));
}

#[test]
fn policy_field_boundaries_are_independent() {
    let read = |value: &Value| policy::read(&serde_json::to_vec(value).unwrap(), VALIDATORS);
    let mut valid = snapshot();
    valid["issuedAt"] = json!("253402300799");
    valid["lastLedger"] = valid["firstLedger"].clone();
    valid["epoch"] = json!("a-_1".repeat(16));
    valid["signers"][0]["displayLabel"] = json!("é".repeat(120));
    read(&valid).unwrap();
    for (field, bad) in [
        ("schema", json!("stemproof/policy/1")),
        ("protocol", json!(0)),
        ("issuedAt", json!("253402300800")),
        ("firstLedger", json!(0)),
        ("lastLedger", json!(0)),
        ("deploymentWasmHash", json!("00".repeat(32))),
        ("epoch", json!("")),
        ("epoch", json!("x".repeat(65))),
        ("epoch", json!("epoch.1")),
        ("networkPassphrase", json!("unrecognized")),
    ] {
        let mut changed = valid.clone();
        changed[field] = bad;
        assert_eq!(
            policy::validate_roster(
                policy::decode(&serde_json::to_vec(&changed).unwrap()).unwrap()
            )
            .err(),
            Some("BAD_POLICY"),
            "{field}"
        );
    }
    for label in [" ".into(), "a\nb".into(), "é".repeat(121)] {
        let mut changed = valid.clone();
        changed["signers"][0]["displayLabel"] = json!(label);
        assert_eq!(read(&changed).err(), Some("BAD_ROSTER"));
    }
    let mut missing = valid.clone();
    missing["signers"][0]
        .as_object_mut()
        .unwrap()
        .remove("payout");
    assert_eq!(read(&missing).err(), Some("BAD_ROSTER"));
    let mut extra = valid.clone();
    extra["signers"][3]["payout"] = valid["signers"][0]["payout"].clone();
    assert_eq!(read(&extra).err(), Some("BAD_ROSTER"));
}

#[test]
fn reject_duplicate_identities_destinations_and_keys() {
    for field in ["participantId", "payout", "publicKey"] {
        let mut p = snapshot();
        p["signers"][2][field] = p["signers"][1][field].clone();
        assert!(matches!(
            policy::read(p.to_string().as_bytes(), VALIDATORS),
            Err("BAD_ROSTER")
        ));
    }
    let mut p = snapshot();
    p["signers"][0]["publicKey"] = json!("00".repeat(32));
    assert!(matches!(
        policy::read(p.to_string().as_bytes(), VALIDATORS),
        Err("BAD_ROSTER")
    ));
    // Canonical identity point is weak (small order) yet torsion-free and canonically encoded.
    let mut identity_bytes = [0u8; 32];
    identity_bytes[0] = 1;
    p["signers"][0]["publicKey"] = json!(hex::encode(identity_bytes));
    assert_eq!(
        policy::read(p.to_string().as_bytes(), VALIDATORS).err(),
        Some("BAD_ROSTER")
    );
    // Smart account pin validation rejects zero rpIdHash, zero originHash and duplicate contractId.
    let sa = |id: &str, rp: String, origin: String| {
        json!({
            "contractId": id,
            "rootPasskey": "04".to_string() + &"00".repeat(64),
            "rpIdHash": rp,
            "originHash": origin,
            "expiresAt": "100",
            "maxPerOrder": "10",
            "spent": "0",
            "cap": "100",
            "delegates": [],
        })
    };
    let c1 = "CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD";
    let c2 = "CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V";
    let nonzero = "11".repeat(32);
    let zero = "00".repeat(32);
    for (accounts, expected) in [
        (
            vec![sa(c1, zero.clone(), nonzero.clone())],
            Some("BAD_POLICY"),
        ),
        (vec![sa(c1, nonzero.clone(), zero)], Some("BAD_POLICY")),
        (
            vec![
                sa(c1, nonzero.clone(), nonzero.clone()),
                sa(c1, nonzero.clone(), nonzero.clone()),
            ],
            Some("BAD_POLICY"),
        ),
        (
            vec![
                sa(c1, nonzero.clone(), nonzero.clone()),
                sa(c2, nonzero.clone(), nonzero),
            ],
            None,
        ),
    ] {
        let mut s = snapshot();
        s["smartAccounts"] = json!(accounts);
        assert_eq!(
            policy::read(s.to_string().as_bytes(), VALIDATORS).err(),
            expected
        );
    }
}

#[test]
fn require_an_independent_quorum_and_consistent_interval() {
    let validators = std::str::from_utf8(VALIDATORS).unwrap();
    for invalid in [
        validators.replace("threshold = 1", "threshold = 0"),
        validators.replace("threshold = 2", "threshold = 0"),
        validators.replace("threshold = 2", "threshold = 4"),
        validators.replace("testnet", "public"),
    ] {
        let mut p = snapshot();
        p["validatorFileSha256"] = json!(hex::encode(Sha256::digest(invalid.as_bytes())));
        assert!(policy::read(p.to_string().as_bytes(), invalid.as_bytes()).is_err());
    }
    for (field, x) in [
        ("firstLedger", json!(0)),
        ("lastLedger", json!(3)),
        ("issuedAt", json!("18446744073709551615")),
    ] {
        let mut p = snapshot();
        p[field] = x;
        assert!(policy::read(p.to_string().as_bytes(), VALIDATORS).is_err());
    }
}

#[test]
fn session_enrollment_requires_explicit_roster_and_preserves_history() {
    let mut d = snapshot();
    let mut r = json!({"schema":"stemproof/roster/1","signers":d["signers"].take()});
    d.as_object_mut().unwrap().remove("signers");
    d.as_object_mut().unwrap().remove("validatorFileSha256");
    d["schema"] = json!("stemproof/deployment/1");
    d["firstLedger"] = json!(7000000);
    d["lastLedger"] = json!(7000030);
    d["policyId"] = json!("13".repeat(32));
    let fresh = ed25519_dalek::SigningKey::from_bytes(&[79; 32]).verifying_key();
    r["signers"][2]["publicKey"] = json!(hex::encode(fresh.as_bytes()));
    let deployment = serde_json::to_vec(&d).unwrap();
    let roster = serde_json::to_vec(&r).unwrap();
    let session = policy::enroll(&deployment, &roster, VALIDATORS).unwrap();
    let current = policy::read(&session, VALIDATORS).unwrap();
    let old = policy::read(POLICY, VALIDATORS).unwrap();
    let m = manifest();
    assert_eq!(current.signers[2].public_key.0, fresh.to_bytes());
    assert_eq!(old.signers[2].public_key, m.purchase.items[2].musician);
    for ledger in [7000000, 7000030] {
        current
            .check(&m.purchase, &current.epoch, ledger, 30)
            .unwrap();
        assert_eq!(
            old.check(&m.purchase, &old.epoch, ledger, 30),
            Err("NO_COVERAGE")
        );
    }
    old.check(&m.purchase, &old.epoch, 6301558, 30).unwrap();
    assert_eq!(
        current.check(&m.purchase, &current.epoch, 6301558, 30),
        Err("NO_COVERAGE")
    );
    for invalid in [POLICY, &serde_json::to_vec(&m).unwrap(), b"{}"] {
        assert!(matches!(
            policy::enroll(&deployment, invalid, VALIDATORS),
            Err("BAD_ROSTER")
        ));
    }
    assert!(policy::enroll(POLICY, &roster, VALIDATORS).is_err());
}

#[test]
fn independent_brief_uses_bounded_canonical_fields() {
    let mut b: Value = serde_json::from_slice(BRIEF).unwrap();
    b["label"] = json!("星".repeat(120));
    let mut bytes = serde_json::to_vec(&b).unwrap();
    bytes.resize(131072, b' ');
    assert!(Brief::decode(&bytes).is_ok());
    bytes.push(b' ');
    assert!(matches!(Brief::decode(&bytes), Err("LIMIT")));
    for (field, x) in [
        ("campaignId", json!("AB".repeat(32))),
        ("recipientId", json!("f".repeat(63))),
        ("label", json!("星".repeat(121))),
        ("label", json!("  ")),
        ("label", json!("a\nb")),
        ("useCode", json!(2)),
        ("useAt", json!("01")),
        ("useAt", json!(1234)),
        ("useAt", json!("18446744073709551615")),
        ("schema", json!("stemproof/manifest/2")),
    ] {
        let mut invalid = b.clone();
        invalid[field] = x;
        assert!(
            Brief::decode(invalid.to_string().as_bytes()).is_err(),
            "{field}"
        );
    }
}

#[test]
fn wallet_approvals_bind_action_slot_destination_and_master_offline() {
    use ed25519_dalek::{Signer, SigningKey};
    use stemproof_package::{
        digest,
        scalars::{Address, Fixed},
    };
    let generate = || {
        let mut bytes = [0; 32];
        getrandom::fill(&mut bytes).unwrap();
        SigningKey::from_bytes(&bytes)
    };
    let mut m = manifest();
    let keys = [generate(), generate(), generate()];
    for (item, key) in m.purchase.items.iter_mut().zip(&keys) {
        item.musician = Fixed(key.verifying_key().to_bytes());
        item.payee = Address(item.musician.0).into();
    }
    let p = m.purchase.clone();
    for (item, key) in m.purchase.items.iter_mut().zip(&keys) {
        let digest = digest::standing_grant(&p, item);
        let payload = format!(
            "Stellar Signed Message:\nStemProof: publish stem\n{}",
            hex::encode(digest.0)
        );
        item.grant_signature = Fixed(key.sign(&Sha256::digest(payload)).to_bytes());
        assert!(signatures::verify(item.musician, digest, item.grant_signature).is_err());
        let mut redirected = item.clone();
        redirected.payee = Address(generate().verifying_key().to_bytes()).into();
        assert!(signatures::verify_standing_grant(&p, &redirected).is_err());
    }
    signatures::verify_standing_grants(&m.purchase).unwrap();
    let editor = generate();
    m.edition.editor = Fixed(editor.verifying_key().to_bytes());
    let payload = format!(
        "Stellar Signed Message:\nStemProof: sign edition\n{}",
        hex::encode(m.edition.digest(&m.purchase).0)
    );
    m.edition.signature = Fixed(editor.sign(&Sha256::digest(payload)).to_bytes());
    m.edition.verify(&m.purchase).unwrap();
    m.edition.master_digest.0[0] ^= 1;
    assert!(m.edition.verify(&m.purchase).is_err());
    m.purchase.items[1].grant_signature = m.purchase.items[0].grant_signature;
    assert_eq!(signatures::verify_standing_grants(&m.purchase), Err(1));
}

#[test]
fn wallet_binding_requires_policy_and_matching_key() {
    let mut m = manifest();
    let mut p = snapshot();
    p.as_object_mut().unwrap().remove("signers");
    assert!(
        recognize(&m, &p)
            .iter()
            .all(|r| r["reason"] == "WALLET_VERIFIED")
    );
    m.purchase.items[0].musician.0[0] ^= 1;
    m.edition.editor.0[0] ^= 1;
    assert_eq!(
        recognize(&m, &p)
            .iter()
            .filter(|r| r["reason"] == "UNKNOWN_SIGNER")
            .count(),
        2
    );
}

#[test]
fn self_owned_slots_pass_recognition_while_external_duplicates_fail() {
    let mut m = manifest();
    let mut p = snapshot();
    p.as_object_mut().unwrap().remove("signers");

    // 1 self-owned slot (slot 0 musician & payee equal payer) passes recognition cleanly.
    let payer_key = stemproof_package::scalars::Fixed(m.purchase.payer.0);
    m.purchase.items[0].musician = payer_key;
    m.purchase.items[0].payee = m.purchase.payer.into();
    m.purchase.items[0].price.0 = 0;
    let one_self = recognize(&m, &p);
    assert_eq!(one_self.len(), 4);
    assert!(one_self.iter().all(|f| f["status"] == "pass"));

    // 2 self-owned slots (slot 0 & slot 1) with distinct source digests also pass recognition.
    m.purchase.items[1].musician = payer_key;
    m.purchase.items[1].payee = m.purchase.payer.into();
    m.purchase.items[1].price.0 = 0;
    m.purchase.items[1].source.0[0] ^= 1;
    let two_self = recognize(&m, &p);
    assert_eq!(two_self.len(), 4);
    assert!(two_self.iter().all(|f| f["status"] == "pass"));

    // External duplicate payout still fails even when slot 0 is self-owned.
    m.purchase.items[1].payee = m.purchase.items[2].payee;
    m.purchase.items[1].musician = m.purchase.items[2].musician;
    m.purchase.items[1].price = m.purchase.items[2].min_price;
    let dup_ext = recognize(&m, &p);
    assert!(
        dup_ext
            .iter()
            .any(|f| f["reason"] == "DUPLICATE_MUSICIAN" && f["status"] == "fail")
    );
    assert!(
        dup_ext
            .iter()
            .any(|f| f["reason"] == "DUPLICATE_PAYOUT" && f["status"] == "fail")
    );

    // Same musician key reused across a self-owned slot and an external slot must fail.
    let mut mixed_dup = manifest();
    mixed_dup.purchase.items[0].musician = payer_key;
    mixed_dup.purchase.items[0].payee = mixed_dup.purchase.payer.into();
    mixed_dup.purchase.items[0].price.0 = 0;
    mixed_dup.purchase.items[1].musician = payer_key;
    let mixed_findings = recognize(&mixed_dup, &p);
    assert!(mixed_findings.iter().any(|f| f["target"] == "slot:1"
        && f["reason"] == "DUPLICATE_MUSICIAN"
        && f["status"] == "fail"));
}
