use stemproof_verification::zk::review;
const RECEIPT: &[u8] = include_bytes!("../../../fixtures/compliance/checkout.stpf");
const BRIEF: &str = include_str!("../../../fixtures/compliance/brief.txt");
#[test]
fn redacted_checkout_requires_an_independent_brief_and_certificate() {
    let ok = review(RECEIPT, BRIEF.trim());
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
