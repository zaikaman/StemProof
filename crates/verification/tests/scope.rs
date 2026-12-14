use stemproof_package::{manifest::Manifest, scalars::Decimal};
use stemproof_verification::{
    agreements,
    brief::Brief,
    findings::{Finding, Status},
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
fn compare_ids_not_same_label_and_never_infer_missing_brief() {
    let (m, mut b) = fixture();
    let good = scope::check(&m, Some(&b), [2; 3], Some(1));
    assert!(!good.is_empty() && good.iter().all(|x| x.status == Status::Pass));
    assert!(has(
        &scope::check(&m, None, [2; 3], Some(1)),
        Status::Unknown,
        "NO_BRIEF"
    ));
    b.campaign_id.0[0] ^= 1;
    b.recipient_id.0[1] ^= 1;
    b.use_code = 2;
    let rows = scope::check(&m, Some(&b), [2; 3], Some(1));
    for reason in ["CAMPAIGN_MISMATCH", "RECIPIENT_MISMATCH", "USE_MISMATCH"] {
        assert!(has(&rows, Status::Fail, reason));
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
    let deadline = m.purchase.items[0].accept_before.0;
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
}

#[test]
fn private_text_mismatch_preserves_valid_math_and_prevents_permission() {
    let (mut m, b) = fixture();
    m.private_terms[1].agreement = m.private_terms[1].agreement.replace("\r\n", "\n");
    let sigs = agreements::check(&m);
    assert!(has(&sigs, Status::Fail, "TERMS_CHANGED"));
    assert_eq!(
        sigs.iter()
            .filter(|x| x.reason.as_str() == "CONSENT_VALID")
            .count(),
        3
    );
    assert!(has(&sigs, Status::Pass, "EDITION_VALID"));
    assert!(has(
        &scope::check(&m, Some(&b), [2; 3], Some(1)),
        Status::Fail,
        "INVALID_GRANT"
    ));
    m.purchase.items[0].signature.0[0] ^= 1;
    m.edition.signature.0[63] ^= 1;
    let sigs = agreements::check(&m);
    for reason in ["TERMS_CHANGED", "BAD_CONSENT", "BAD_EDITION_SIGNATURE"] {
        assert!(has(&sigs, Status::Fail, reason));
    }
    assert_eq!(
        sigs.iter()
            .filter(|x| x.reason.as_str() == "CONSENT_VALID")
            .count(),
        2
    );
}
