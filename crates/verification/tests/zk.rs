use stemproof_verification::zk;
const VALIDATORS: &[u8] = include_bytes!("../../../fixtures/trust/validators.toml");
const POLICY: &[u8] = include_bytes!("../../../fixtures/compliance/policy.json");
fn review(data: &[u8], brief: &str) -> zk::Report {
    zk::review(data, brief, POLICY, VALIDATORS)
}
const RECEIPT: &[u8] = include_bytes!("../../../fixtures/compliance/checkout.stpf");
const BRIEF: &str = include_str!("../../../fixtures/compliance/brief.txt");
#[test]
fn redacted_checkout_requires_an_independent_brief_and_certificate() {
    let ok = review(RECEIPT, BRIEF.trim());
    assert_eq!(
        review(RECEIPT, &BRIEF.trim().to_ascii_uppercase()).brief_commitment,
        ok.brief_commitment
    );
    assert_eq!((ok.status, ok.reason), ("pass", "ZK_PROOF_MATCH"));
    assert_eq!(review(RECEIPT, "").reason, "ZK_INPUT_MISMATCH");
    assert_eq!(
        review(RECEIPT, &"00".repeat(32)).reason,
        "ZK_INPUT_MISMATCH"
    );
    for (offset, reason) in [
        (4, "ZK_VK_UNTRUSTED"),
        (36, "ZK_INPUT_MISMATCH"),
        (68, "ZK_INPUT_MISMATCH"),
        (100, "ZK_INPUT_MISMATCH"),
        (132, "ZK_INPUT_MISMATCH"),
        (164, "ZK_INPUT_MISMATCH"),
        (196, "ZK_INPUT_MISMATCH"),
        (452, "ZK_PROOF_INVALID"),
        (707, "ZK_PROOF_INVALID"),
    ] {
        let mut bad = RECEIPT.to_vec();
        bad[offset] ^= 1;
        assert_eq!(review(&bad, BRIEF.trim()).reason, reason, "{offset}");
    }
    for end in [0, 1, 707, 708, RECEIPT.len() - 1] {
        assert_eq!(review(&RECEIPT[..end], BRIEF.trim()).status, "fail");
    }
}

#[test]
fn canonical_bounded_codec() {
    use stemproof_package::zk_table::{SIZE, Section};
    let prefix = &RECEIPT[..SIZE];
    let mut section = Section::decode(prefix).unwrap();
    assert_eq!(section.encode().unwrap(), prefix);
    section.proof = &[];
    assert!(section.encode().is_none());
    assert!(Section::decode(&prefix[..SIZE - 1]).is_none());
    assert!(Section::decode(&[0; SIZE]).is_none());
    assert!(Section::decode(RECEIPT).is_none());
}

#[test]
fn a_proof_cannot_authorize_multiple_items_or_a_different_settlement() {
    use stemproof_package::{
        confidential::Section, grant::LicenseOrder, scalars::record, zk_table::SIZE,
    };
    let (zk, conf) = RECEIPT.split_at(SIZE);
    let payment = Section::decode(conf).unwrap();
    let mut order: LicenseOrder = record(payment.order).unwrap();
    order.items.push(order.items[0].clone());
    let encoded = serde_json::to_vec(&order).unwrap();
    let multi = Section {
        order: &encoded,
        ..payment
    }
    .encode()
    .unwrap();
    let studio = include_bytes!("../../../fixtures/compliance/studio.stpf");
    for wrong in [multi.as_slice(), &studio[SIZE..]] {
        assert_eq!(
            review(&[zk, wrong].concat(), BRIEF.trim()).reason,
            "ZK_INPUT_MISMATCH"
        );
    }
}

#[test]
fn policy_rejects_changed_or_duplicate_verifying_keys() {
    use stemproof_verification::policy::{decode, validate_roster};
    let raw = include_bytes!("../../../fixtures/compliance/policy.json");
    let mut altered = decode(raw).unwrap();
    altered.zk_verifying_keys[0].0[31] ^= 1;
    assert_eq!(validate_roster(altered).err(), Some("ZK_VK_UNTRUSTED"));
    let mut duplicate = decode(raw).unwrap();
    duplicate
        .zk_verifying_keys
        .push(duplicate.zk_verifying_keys[0]);
    assert_eq!(validate_roster(duplicate).err(), Some("ZK_VK_UNTRUSTED"));
}

#[test]
fn unified_v4_policy_validates_and_rejects_untrusted_checkout_or_vk() {
    use stemproof_verification::policy::{decode, read, validate_roster};
    let raw = include_bytes!("../../../fixtures/trust/v4-policy.json");
    let validators = include_bytes!("../../../fixtures/trust/validators.toml");
    let parsed = read(raw, validators).unwrap();
    assert_eq!(parsed.epoch, "testnet-p30-20261231-plonk");
    assert_eq!(parsed.zk_verifying_keys.len(), 1);
    assert_eq!(parsed.allowed_assets.len(), 2);

    let mut altered = decode(raw).unwrap();
    altered.zk_verifying_keys[0].0[0] ^= 1;
    assert_eq!(validate_roster(altered).err(), Some("ZK_VK_UNTRUSTED"));

    let mut bad_checkout = serde_json::from_slice::<serde_json::Value>(raw).unwrap();
    bad_checkout["checkout"] =
        serde_json::json!("CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V");
    let bad = decode(&serde_json::to_vec(&bad_checkout).unwrap()).unwrap();
    assert!(validate_roster(bad).is_ok());
    assert_eq!(
        zk::review(RECEIPT, BRIEF.trim(), raw, validators).status,
        "fail"
    );

    // A valid policy cannot be used to reroute an existing receipt to
    // unrelated checkout contract IDs before pairing.
    use stemproof_package::{confidential::Section, zk_table::SIZE};
    let (zk, conf) = RECEIPT.split_at(SIZE);
    let payment = Section::decode(conf).unwrap();
    for checkout_id in [
        "CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD",
        "CBZMR5ONXSVB4O6SNVRFIQ65QFUFVJ5HDYJSGN24SNCDZWTUUODUHMSD",
        "CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V",
    ] {
        let mut order: serde_json::Value = serde_json::from_slice(payment.order).unwrap();
        order["checkout"] = serde_json::json!(checkout_id);
        let encoded = serde_json::to_vec(&order).unwrap();
        let rerouted = Section {
            order: &encoded,
            ..payment
        }
        .encode()
        .unwrap();
        assert_eq!(
            review(&[zk, rerouted.as_slice()].concat(), BRIEF.trim()).reason,
            "ZK_INPUT_MISMATCH"
        );
    }
}

#[test]
fn runtime_enrollment_supports_new_network_and_key_pins_but_never_crosses_networks() {
    use serde_json::{Value, json};
    use sha2::{Digest, Sha256};
    let mut policy: Value = serde_json::from_slice(POLICY).unwrap();
    let public = include_bytes!("../../../fixtures/receipts/upstream/public.toml");
    policy["networkPassphrase"] = json!(externalize_core::Network::PUBLIC);
    policy["nativeSac"] = json!("CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA");
    policy["epoch"] = json!("rotated");
    policy["validatorFileSha256"] = json!(hex::encode(Sha256::digest(public)));
    let raw = serde_json::to_vec(&policy).unwrap();
    assert!(stemproof_verification::policy::read(&raw, public).is_ok());
    assert_eq!(
        zk::review(RECEIPT, BRIEF.trim(), &raw, public).status,
        "fail"
    );
    assert_eq!(
        zk::review(RECEIPT, BRIEF.trim(), POLICY, public).reason,
        "VALIDATOR_MISMATCH"
    );
    let mut altered: Value = serde_json::from_slice(POLICY).unwrap();
    altered["zkVerifyingKeyData"][0] = json!("00".repeat(1088));
    assert_eq!(
        zk::review(
            RECEIPT,
            BRIEF.trim(),
            &serde_json::to_vec(&altered).unwrap(),
            VALIDATORS
        )
        .reason,
        "ZK_VK_UNTRUSTED"
    );
}
