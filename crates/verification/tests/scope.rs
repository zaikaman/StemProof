use stemproof_package::{manifest::Manifest, scalars::Decimal};
use stemproof_verification::{
    agreements,
    brief::Brief,
    findings::{Finding, Status, Target},
    permissions::Delivery,
    scope,
};

fn fixture() -> (Manifest, Brief) {
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let m = Manifest::decode(cases[0]["manifest"].to_string().as_bytes()).unwrap();
    let mut b = Brief::decode(include_bytes!("../../../fixtures/briefs/a.json")).unwrap();
    b.campaign_id = m.private_terms[0].campaign_id;
    b.recipient_id = m.private_terms[0].recipient_id;
    (m, b)
}

fn has(rows: &[Finding], status: Status, reason: &str) -> bool {
    rows.iter()
        .any(|x| x.status == status && x.reason.as_str() == reason)
}

#[test]
fn settlement_requires_the_enrolled_testnet_epoch_and_code() {
    let wav = std::fs::read("../../fixtures/masters/a.wav").unwrap();
    let brief = include_bytes!("../../../fixtures/briefs/a.json");
    let validators = include_bytes!("../../../fixtures/trust/validators.toml");
    let policy = include_bytes!("../../../fixtures/trust/policy.json");
    let verify =
        |raw: &[u8]| stemproof_verification::review::review(&wav, None, brief, raw, validators);
    assert_eq!(verify(policy).overall, Status::Pass);
    for (field, value) in [
        ("epoch", "unknown".to_owned()),
        ("deploymentWasmHash", "ab".repeat(32)),
    ] {
        let mut changed: serde_json::Value = serde_json::from_slice(policy).unwrap();
        changed[field] = value.into();
        let report = verify(&serde_json::to_vec(&changed).unwrap());
        assert_eq!(report.overall, Status::Fail);
        assert!(has(&report.findings, Status::Fail, "POLICY_MISMATCH"));
    }
}

#[test]
fn compare_ids_not_same_label_and_never_infer_missing_brief() {
    let (m, mut b) = fixture();
    let good = scope::check(&m, Some(&b), [2; 3], Some(1));
    assert!(!good.is_empty() && good.iter().all(|x| x.status == Status::Pass));
    assert!(has(&good, Status::Pass, "SCOPE_MATCH"));
    assert!(has(
        &scope::check(&m, None, [2; 3], Some(1)),
        Status::Unknown,
        "NO_BRIEF"
    ));
    b.campaign_id.0[0] ^= 1;
    b.recipient_id.0[1] ^= 1;
    b.use_code = 2;
    let rows = scope::check(&m, Some(&b), [2; 3], Some(1));
    assert!(!has(&rows, Status::Pass, "SCOPE_MATCH"));
    for reason in ["CAMPAIGN_MISMATCH", "RECIPIENT_MISMATCH", "USE_MISMATCH"] {
        assert!(has(&rows, Status::Fail, reason));
    }
}

#[test]
fn each_inconsistent_grant_reports_the_specific_scope_failure() {
    let (m, b) = fixture();
    let check = |changed: Manifest, reason| {
        let rows = scope::check(&changed, Some(&b), [2; 3], Some(1));
        assert!(rows.iter().any(|row| row.target == Target::Slot(1)
            && row.status == Status::Fail
            && row.reason.as_str() == reason));
        assert!(!has(&rows, Status::Pass, "SCOPE_MATCH"));
    };
    let mut changed = m.clone();
    changed.private_terms[1].campaign_id.0[0] ^= 1;
    check(changed, "PROJECT_MISMATCH");
    let mut changed = m.clone();
    changed.private_terms[1].recipient_id.0[0] ^= 1;
    check(changed, "PROJECT_MISMATCH");
    let mut changed = m.clone();
    changed.private_terms[1].editor.0[0] ^= 1;
    check(changed, "PROJECT_MISMATCH");
    let mut changed = m.clone();
    changed.private_terms[1].valid_until = changed.private_terms[1].valid_from;
    check(changed, "INVALID_TERMS");
    let mut changed = m.clone();
    changed.private_terms[1].use_code = 2;
    check(changed, "INVALID_TERMS");
    for agreement in ["", "invalid\0text"] {
        let mut changed = m.clone();
        changed.private_terms[1].agreement = agreement.into();
        check(changed, "INVALID_TERMS");
    }
}

#[test]
fn recipient_mismatch_blocks_private_handoff_only() {
    let (m, mut b) = fixture();
    b.recipient_id.0[0] ^= 1;
    for mode in [Delivery::Listening, Delivery::Private, Delivery::Backup] {
        let rows = scope::delivery(&m, Some(&b), [2; 3], Some(1), mode);
        assert_eq!(
            rows.iter().all(|x| x.status == Status::Pass),
            mode == Delivery::Listening
        );
    }
}

#[test]
fn purchase_deadline_and_requested_use_are_separate() {
    let (m, mut b) = fixture();
    let start = m.private_terms[0].valid_from.0;
    let end = m.private_terms[0].valid_until.0;
    let deadline = m.purchase.items[0].valid_until.0;
    for (at, allowed) in [
        (start - 1, false),
        (start, true),
        (end - 1, true),
        (end, false),
    ] {
        b.use_at = Decimal(at);
        let rows = scope::check(&m, Some(&b), [2; 3], Some(deadline - 1));
        assert_eq!(has(&rows, Status::Fail, "OUT_OF_SCOPE"), !allowed);
        assert_eq!(rows.iter().all(|x| x.status == Status::Pass), allowed);
    }
    b.use_at = Decimal(start);
    let late = scope::check(&m, Some(&b), [2; 3], Some(deadline));
    assert!(has(&late, Status::Fail, "EXPIRED"));
    let early = scope::check(
        &m,
        Some(&b),
        [2; 3],
        Some(m.purchase.items[0].valid_from.0 - 1),
    );
    assert!(has(&early, Status::Fail, "NOT_YET_VALID"));
}

#[test]
fn private_text_mismatch_preserves_valid_math_and_prevents_permission() {
    let (mut m, b) = fixture();
    m.private_terms[1].agreement = m.private_terms[1].agreement.replace("\r\n", "\n");
    let sigs = agreements::check(&m);
    assert!(has(&sigs, Status::Fail, "TERMS_CHANGED"));
    assert_eq!(
        sigs.iter()
            .filter(|x| x.reason.as_str() == "GRANT_VALID")
            .count(),
        3
    );
    assert!(has(&sigs, Status::Pass, "EDITION_VALID"));
    assert!(has(
        &scope::check(&m, Some(&b), [2; 3], Some(1)),
        Status::Fail,
        "INVALID_GRANT"
    ));
    m.purchase.items[0].grant_signature.0[0] ^= 1;
    m.edition.signature.0[63] ^= 1;
    let sigs = agreements::check(&m);
    for reason in ["TERMS_CHANGED", "BAD_GRANT", "BAD_EDITION_SIGNATURE"] {
        assert!(has(&sigs, Status::Fail, reason));
    }
    assert_eq!(
        sigs.iter()
            .filter(|x| x.reason.as_str() == "GRANT_VALID")
            .count(),
        2
    );
}
