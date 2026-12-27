use stemproof_package::{confidential::Section, limits};
use stemproof_verification::confidential;
const VALIDATORS: &[u8] = include_bytes!("../../../fixtures/trust/validators.toml");
const ZK_POLICY: &[u8] = include_bytes!("../../../fixtures/confidential/zk-policy.json");
const POLICY: &[u8] = include_bytes!("../../../fixtures/confidential/policy.json");

#[test]
fn confidential_reconciliation() {
    let review =
        |data: &[u8], key: Option<&[u8]>| confidential::review(data, key, POLICY, VALIDATORS);
    let receipt = include_bytes!("../../../fixtures/confidential/checkout.conf");
    let key = include_bytes!("../../../fixtures/confidential/rehearsal.spview");
    let table = Section::decode(receipt).unwrap();
    assert!(stemproof_verification::confidential::opening(table.transfer, key).is_none());
    assert_eq!(review(receipt, None).proof_system, Some("UltraHonk-non-ZK"));
    assert_eq!(table.encode().unwrap(), receipt);
    assert_eq!(review(receipt, None).reason, "VIEW_KEY_MISSING");
    assert_eq!(review(receipt, Some(key)).reason, "CONFIDENTIAL_MATCH");
    let mut wrong = *key;
    wrong[75] ^= 1;
    assert_eq!(
        review(receipt, Some(&wrong)).reason,
        "CONFIDENTIAL_MISMATCH"
    );
    let mut bad = receipt.to_vec();
    bad[table.transfer.as_ptr() as usize - receipt.as_ptr() as usize + 200] ^= 1;
    assert_eq!(review(&bad, Some(key)).reason, "CONFIDENTIAL_MISMATCH");
    assert!(Section::decode(&receipt[..receipt.len() - 1]).is_err());
    assert!(Section::decode(&vec![0; limits::CONF_MAX + 1]).is_err());
}

#[test]
fn zk_checkout_is_deployment_bound_and_never_downgrades() {
    let review =
        |data: &[u8], key: Option<&[u8]>| confidential::review(data, key, ZK_POLICY, VALIDATORS);
    let data = include_bytes!("../../../fixtures/confidential/zk-studio.conf");
    let key = include_bytes!("../../../fixtures/confidential/zk-studio.spview");
    let other = include_bytes!("../../../fixtures/confidential/studio.spview");
    let section = Section::decode(data).unwrap();
    assert_eq!(
        stemproof_verification::confidential::opening(section.transfer, key),
        Some(70_000_000)
    );
    let report = review(data, Some(key));
    assert_eq!(report.proof_system, Some("UltraHonk-ZK"));
    assert_eq!(report.amount.as_deref(), Some("70000000"));
    assert_eq!(report.ledger, Some(6456332));
    assert_eq!(review(data, None).reason, "VIEW_KEY_MISSING");
    assert_eq!(review(data, Some(other)).reason, "CONFIDENTIAL_MISMATCH");
    let old =
        Section::decode(include_bytes!("../../../fixtures/confidential/studio.conf")).unwrap();
    for swapped in [
        Section {
            transfer: old.transfer,
            ..section
        },
        Section {
            proof: old.proof,
            ..section
        },
        Section {
            order: old.order,
            ..section
        },
    ] {
        let rejected = review(&swapped.encode().unwrap(), Some(key));
        assert_eq!(rejected.status, "fail");
        assert!(rejected.proof_system.is_none());
    }
}

#[test]
fn opening_rejects_malformed_payloads_and_noncanonical_scalars() {
    use sha2::{Digest, Sha256};
    use stellar_xdr::{Limits, ScMapEntry, ScSymbol, ScVal, WriteXdr};
    use stemproof_verification::confidential::opening;

    let section = Section::decode(include_bytes!(
        "../../../fixtures/confidential/zk-studio.conf"
    ))
    .unwrap();
    let original = include_bytes!("../../../fixtures/confidential/zk-studio.spview");
    for (range, byte) in [(36..44, 0), (36..44, 255), (44..76, 0), (44..76, 255)] {
        let mut bad = *original;
        bad[range].fill(byte);
        assert_eq!(opening(section.transfer, &bad), None);
    }
    let bad_map = ScVal::Map(Some(
        vec![ScMapEntry {
            key: ScVal::Symbol(ScSymbol("proof".try_into().unwrap())),
            val: ScVal::Void,
        }]
        .try_into()
        .unwrap(),
    ));
    for bytes in [
        vec![0; 32769],
        ScVal::Void.to_xdr(Limits::none()).unwrap(),
        bad_map.to_xdr(Limits::none()).unwrap(),
    ] {
        let mut bad = *original;
        bad[4..36].copy_from_slice(&Sha256::digest(&bytes));
        assert_eq!(opening(&bytes, &bad), None);
    }

    // Mix the two real deployments without modifying the transfer or certificate.
    let old =
        Section::decode(include_bytes!("../../../fixtures/confidential/studio.conf")).unwrap();
    let old_order: serde_json::Value = serde_json::from_slice(old.order).unwrap();
    let order: serde_json::Value = serde_json::from_slice(section.order).unwrap();
    for field in ["asset", "checkout"] {
        let raw = std::str::from_utf8(section.order).unwrap().replace(
            order[field].as_str().unwrap(),
            old_order[field].as_str().unwrap(),
        );
        let mixed = Section {
            order: raw.as_bytes(),
            ..section
        }
        .encode()
        .unwrap();
        assert_eq!(
            confidential::review(&mixed, Some(original), ZK_POLICY, VALIDATORS).reason,
            "CONFIDENTIAL_MISMATCH"
        );
    }
}

#[test]
fn trust_is_selected_by_the_reviewer_and_not_by_the_receipt() {
    use serde_json::{Value, json};
    let data = include_bytes!("../../../fixtures/confidential/zk-studio.conf");
    let key = include_bytes!("../../../fixtures/confidential/zk-studio.spview");
    let check = |policy: &[u8], validators: &[u8]| {
        confidential::review(data, Some(key), policy, validators)
    };
    assert_eq!(check(POLICY, VALIDATORS).status, "fail");
    assert_eq!(check(ZK_POLICY, b"wrong").reason, "VALIDATOR_MISMATCH");
    assert_eq!(check(&[], VALIDATORS).reason, "NO_POLICY");
    let original: Value = serde_json::from_slice(ZK_POLICY).unwrap();
    for (path, value) in [
        ("/protocol", json!(31)),
        ("/firstLedger", json!(6456333)),
        ("/lastLedger", json!(6456331)),
        (
            "/confidentialAssets/0/proofSystem",
            json!("UltraHonk-non-ZK"),
        ),
        (
            "/confidentialAssets/0/contract",
            serde_json::from_slice::<Value>(POLICY).unwrap()["confidentialAssets"][0]["contract"]
                .clone(),
        ),
    ] {
        let mut changed = original.clone();
        *changed.pointer_mut(path).unwrap() = value;
        let report = check(&serde_json::to_vec(&changed).unwrap(), VALIDATORS);
        assert_eq!(report.status, "fail", "{path}");
        assert!(report.amount.is_none() && report.tx.is_none());
    }
}
