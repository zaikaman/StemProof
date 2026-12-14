use ed25519_dalek::{Signer, SigningKey};
use stemproof_audio::{pcm, recipe::Recipe, render::render};
use stemproof_package::{digest, manifest::Manifest, scalars::Fixed};
use stemproof_verification::{
    agreements,
    brief::Brief,
    findings::{Finding, Status, Target},
    identity,
    permissions::{self, Delivery},
    policy, scope,
};

fn fixture() -> Manifest {
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    Manifest::decode(cases[0]["manifest"].to_string().as_bytes()).unwrap()
}

fn has(rows: &[Finding], status: Status, reason: &str) -> bool {
    rows.iter()
        .any(|x| x.status == status && x.reason.as_str() == reason)
}

#[test]
fn finished_and_private_matrix() {
    for flags in 0..4 {
        let mut m = fixture();
        m.private_terms[1].flags = (127 & !3) | flags;
        for mode in [Delivery::Listening, Delivery::Private, Delivery::Backup] {
            let rows = permissions::check(&m, [2; 3], mode);
            let allowed = flags == 3 || (flags == 1 && mode == Delivery::Listening);
            assert!(!rows.is_empty());
            assert_eq!(rows.iter().all(|x| x.status == Status::Pass), allowed);
        }
    }
}

#[test]
fn enforce_actual_edits_even_when_muted() {
    for denied in [4, 8, 16, 32, 4 | 8 | 16 | 32] {
        let mut m = fixture();
        let mut r = Recipe::parse(&m.edition.recipe.0).unwrap();
        let t = &mut r.tracks[2];
        t.from = 1;
        t.start = 1;
        t.gain = 1234;
        t.mute = true;
        m.edition.recipe = Fixed(r.encode());
        m.private_terms[2].flags &= !denied;
        let rows = permissions::check(&m, [2; 3], Delivery::Private);
        for (flag, operation) in [
            (4, "trim"),
            (8, "entrance offset"),
            (16, "gain"),
            (32, "mute"),
        ] {
            assert_eq!(
                rows.iter().any(|row| row.target == Target::Slot(2)
                    && row.expected == operation
                    && row.status == Status::Fail),
                denied & flag != 0
            );
        }
        assert_eq!(
            rows.iter()
                .filter(|x| x.reason.as_str() == "PERMISSION_DENIED")
                .count(),
            denied.count_ones() as usize
        );
    }
}

#[test]
fn unlocked_grants_cannot_carry_fixed_arrangements_or_reserved_flags() {
    let mut m = fixture();
    m.private_terms[1].initial_recipe = Some(m.edition.recipe);
    m.private_terms[2].flags |= 256;
    let rows = permissions::check(&m, [2; 3], Delivery::Private);
    let mismatch = rows
        .iter()
        .find(|x| x.reason.as_str() == "ARRANGEMENT_MISMATCH")
        .unwrap();
    assert_eq!(mismatch.target, Target::Slot(1));
    assert!(mismatch.expected.is_null());
    assert_eq!(mismatch.actual, hex::encode(m.edition.recipe.0));
    assert!(has(&rows, Status::Fail, "INVALID_TERMS"));
}

#[test]
fn gain_zero_also_requires_mute_and_recuts_require_unanimity() {
    let mut m = fixture();
    let mut r = Recipe::parse(&m.edition.recipe.0).unwrap();
    r.tracks[1].gain = 0;
    m.edition.recipe = Fixed(r.encode());
    m.private_terms[1].flags &= !32;
    assert!(has(
        &permissions::check(&m, [2; 3], Delivery::Private),
        Status::Fail,
        "PERMISSION_DENIED"
    ));
    m.private_terms[1].flags |= 32;
    r.kind = 1;
    m.edition.recipe = Fixed(r.encode());
    assert!(
        permissions::check(&m, [2; 3], Delivery::Private)
            .iter()
            .all(|x| x.status == Status::Pass)
    );
    m.private_terms[0].flags &= !64;
    let rows = permissions::check(&m, [2; 3], Delivery::Private);
    assert!(has(&rows, Status::Fail, "PERMISSION_DENIED"));
    assert!(has(&rows, Status::Fail, "ARRANGEMENT_MISMATCH"));
}

fn key() -> SigningKey {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).unwrap();
    SigningKey::from_bytes(&bytes)
}

// Isolated authorization tests. None of these orders claim payment or reuse a receipt.
fn sign_grants(m: &mut Manifest, editor: &SigningKey) {
    let musicians = [key(), key(), key()];
    for (i, item) in m.purchase.items.iter_mut().enumerate() {
        item.musician = Fixed(musicians[i].verifying_key().to_bytes());
        item.terms = digest::terms(&m.private_terms[i]);
    }
    let order = digest::order(&m.purchase);
    for (item, key) in m.purchase.items.iter_mut().zip(musicians) {
        item.signature = Fixed(key.sign(&digest::consent(order, item.slot).0).to_bytes());
    }
    sign_edition(m, editor);
}

fn sign_edition(m: &mut Manifest, editor: &SigningKey) {
    m.edition.signature = Fixed(editor.sign(&m.edition.digest(&m.purchase).0).to_bytes());
}

fn brief(m: &Manifest) -> Brief {
    let mut b = Brief::decode(include_bytes!("../../../fixtures/briefs/a.json")).unwrap();
    b.campaign_id = m.private_terms[0].campaign_id;
    b.recipient_id = m.private_terms[0].recipient_id;
    b
}

#[test]
fn signed_ambiguity_is_unknown_and_revoked_handoff_is_private_only() {
    let mut m = fixture();
    let editor = key();
    m.edition.editor = Fixed(editor.verifying_key().to_bytes());
    for t in &mut m.private_terms {
        t.editor = m.edition.editor;
    }
    let b = brief(&m);
    m.private_terms[2].flags |= 128;
    sign_grants(&mut m, &editor);
    let rows = scope::check(&m, Some(&b), [2; 3], Some(1));
    assert!(has(&rows, Status::Unknown, "REVIEW_TERMS"));
    assert!(!rows.iter().any(|x| x.status == Status::Fail));
    m.private_terms[2].flags &= !(128 | 2);
    sign_grants(&mut m, &editor);
    let rows = scope::check(&m, Some(&b), [2; 3], Some(1));
    assert!(has(&rows, Status::Fail, "PERMISSION_DENIED"));
    assert!(
        scope::delivery(&m, Some(&b), [2; 3], Some(1), Delivery::Listening)
            .iter()
            .all(|x| x.status == Status::Pass)
    );
}

#[test]
fn approved_editor_cannot_relabel_an_equal_pcm_trim_or_override_one_grant() {
    let mut m = fixture();
    let editor = key();
    m.edition.editor = Fixed(editor.verifying_key().to_bytes());
    let mut policy = policy::read(
        include_bytes!("../../../fixtures/trust/policy.json"),
        include_bytes!("../../../fixtures/trust/validators.toml"),
    )
    .unwrap();
    policy
        .signers
        .iter_mut()
        .find(|s| s.role == policy::Role::Editor)
        .unwrap()
        .public_key = m.edition.editor;
    let mut r = Recipe::parse(&m.edition.recipe.0).unwrap();
    r.tracks[0].to = 1;
    let sources = [[1, 0, 1, 0], [2, 0, 3, 0], [4, 0, 5, 0]];
    let pcm = sources.each_ref().map(|s| pcm::mono(s, 48000, 1).unwrap());
    for (x, s) in m.purchase.items.iter_mut().zip(pcm) {
        x.source = Fixed(s.digest());
    }
    let original = render(pcm, &r).unwrap();
    m.edition.master_digest = Fixed(pcm::stereo(&original).unwrap().digest());
    m.edition.recipe = Fixed(r.encode());
    m.private_terms[1].flags &= !64;
    for t in &mut m.private_terms {
        t.initial_recipe = Some(m.edition.recipe);
        t.editor = m.edition.editor;
    }
    sign_grants(&mut m, &editor);
    let b = brief(&m);
    let review = |m: &Manifest| scope::check(m, Some(&b), [2; 3], Some(1));
    assert!(
        identity::check(&m, Some(&policy))
            .iter()
            .any(|row| row.target == Target::Editor && row.status == Status::Pass)
    );
    assert!(review(&m).iter().all(|x| x.status == Status::Pass));

    let mut changed = m.clone();
    r.tracks[0].from = 1;
    r.tracks[0].to = 2;
    assert_eq!(render(pcm, &r).unwrap(), original);
    assert_eq!(r.kind, 0);
    changed.edition.recipe = Fixed(r.encode());
    sign_edition(&mut changed, &editor);
    assert!(
        agreements::check(&changed)
            .iter()
            .all(|x| x.status == Status::Pass)
    );
    assert!(has(&review(&changed), Status::Fail, "ARRANGEMENT_MISMATCH"));

    let mut inconsistent = m.clone();
    inconsistent.private_terms[2].initial_recipe = Some(changed.edition.recipe);
    sign_grants(&mut inconsistent, &editor);
    assert!(has(
        &review(&inconsistent),
        Status::Fail,
        "ARRANGEMENT_MISMATCH"
    ));

    m.private_terms[1].editor = Fixed(key().verifying_key().to_bytes());
    sign_grants(&mut m, &editor);
    assert_eq!(
        identity::check(&m, Some(&policy))
            .iter()
            .filter(|x| x.status == Status::Pass)
            .count(),
        1
    );
    assert!(review(&m).iter().any(|row| row.target == Target::Slot(1)
        && row.reason.as_str() == "WRONG_EDITOR"
        && row.status == Status::Fail));
}
