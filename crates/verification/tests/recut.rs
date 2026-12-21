mod support;
use std::fs::read;
use stemproof_audio::recipe::Recipe;
use stemproof_package::{evidence::Evidence, manifest::Manifest, riff, scalars::Fixed};
use stemproof_verification::{agreements, findings::Status, review::review, scope};
use support::*;

#[test]
fn signed_edits_require_unanimous_recut_and_individual_trim_rights() {
    let vectors: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let mut m = Manifest::decode(vectors[0]["manifest"].to_string().as_bytes()).unwrap();
    let editor = key();
    m.edition.editor = Fixed(editor.verifying_key().to_bytes());
    let original = m.edition.recipe;
    for t in &mut m.private_terms {
        t.editor = m.edition.editor;
        t.initial_recipe = Some(original);
    }
    m.private_terms[1].flags &= !64;
    let b = brief(&m);
    let check = |m: &Manifest, expected: Option<&str>| {
        assert!(
            agreements::check(m)
                .iter()
                .all(|r| r.status == Status::Pass)
        );
        let rows = scope::check(m, Some(&b), [2; 3], Some(1));
        if let Some(reason) = expected {
            assert!(
                rows.iter()
                    .any(|r| r.status == Status::Fail && r.reason.as_str() == reason)
            );
        } else {
            assert!(rows.iter().all(|r| r.status == Status::Pass));
        }
    };
    sign_grants(&mut m, &editor);
    check(&m, None);
    let mut recipe = Recipe::parse(&original.0).unwrap();
    recipe.tracks[0].to = 1;
    m.edition.recipe = Fixed(recipe.encode());
    sign_edition(&mut m, &editor);
    check(&m, Some("ARRANGEMENT_MISMATCH"));
    recipe.kind = 1;
    m.edition.recipe = Fixed(recipe.encode());
    sign_edition(&mut m, &editor);
    check(&m, Some("PERMISSION_DENIED"));
    m.edition.recipe = original;
    m.private_terms[0].initial_recipe = None;
    sign_grants(&mut m, &editor);
    check(&m, Some("ARRANGEMENT_MISMATCH"));
    for t in &mut m.private_terms {
        t.flags |= 64;
        t.initial_recipe = None;
    }
    m.edition.recipe = Fixed(recipe.encode());
    m.private_terms[0].flags &= !4;
    sign_grants(&mut m, &editor);
    check(&m, Some("PERMISSION_DENIED"));
    m.private_terms[0].flags |= 4;
    sign_grants(&mut m, &editor);
    check(&m, None);
}

#[test]
fn independent_replay_preserves_original_purchase_and_grants() {
    let file = |s: &str| read(format!("../../fixtures/{s}")).unwrap();
    let inspect = |wav: &[u8]| {
        let result = review(
            wav,
            None,
            &file("briefs/a.json"),
            &file("trust/policy.json"),
            &file("trust/validators.toml"),
        );
        assert_eq!(result.overall, Status::Pass);
        result.context
    };
    let original = file("masters/a.wav");
    let a = inspect(&original);
    let cut = file("masters/recut.wav");
    let b = inspect(&cut);
    assert!(a.purchased_at.is_some());
    assert_eq!(a.purchased_at, b.purchased_at);
    assert_eq!(a.tx_hash, b.tx_hash);
    assert_eq!(a.order_digest, b.order_digest);
    assert_ne!(a.edition_digest, b.edition_digest);
    assert_ne!(a.master_digest, b.master_digest);
    let (pcm, first) = riff::read(&original).unwrap();
    let (samples, second) = riff::read(&cut).unwrap();
    assert_eq!(samples, &pcm[..288000 * 4]);
    let parent = Evidence::parse(first.unwrap()).unwrap();
    let child = Evidence::parse(second.unwrap()).unwrap();
    assert_eq!(parent.proof, child.proof);
    assert_eq!(parent.sources, child.sources);
    let mut x = Manifest::decode(parent.manifest).unwrap();
    let y = Manifest::decode(child.manifest).unwrap();
    assert_eq!(x.edition.recipe.0[1], 0);
    assert_eq!(y.edition.recipe.0[1], 1);
    x.edition = y.edition;
    assert_eq!(x.encode().unwrap(), child.manifest);
}

#[test]
fn delivery_spec_is_independent_of_license_and_payment() {
    use serde_json::json;
    use stemproof_verification::{brief::Brief, findings::Check};
    let file = |s: &str| read(format!("../../fixtures/{s}")).unwrap();
    let policy = file("trust/policy.json");
    let validators = file("trust/validators.toml");
    let original = file("masters/a.wav");
    let cut = file("masters/recut.wav");
    let campaign = file("briefs/a.json");
    let digest = review(&cut, None, &campaign, &policy, &validators)
        .context
        .edition_digest
        .unwrap();
    let mut spec: serde_json::Value = serde_json::from_slice(&campaign).unwrap();
    spec["schema"] = json!("stemproof/brief/2");
    spec["editions"] =
        json!([{"label":"Bumper","editionDigest":digest,"frames":288000,"approval":"approved"}]);
    let check = |wav: &[u8], brief: &serde_json::Value, status, reason| {
        let report = review(
            wav,
            None,
            brief.to_string().as_bytes(),
            &policy,
            &validators,
        );
        assert_eq!(report.overall, status);
        assert!(
            report
                .findings
                .iter()
                .any(|r| r.check == Check::Edition && r.reason.as_str() == reason)
        );
        assert!(
            report
                .findings
                .iter()
                .any(|r| r.check == Check::Settlement && r.status == Status::Pass)
        );
    };
    check(&cut, &spec, Status::Pass, "EDITION_APPROVED");
    check(&original, &spec, Status::Fail, "EDITION_MISMATCH");
    let mut wrong_campaign = spec.clone();
    wrong_campaign["campaignId"] = json!("00".repeat(32));
    check(&cut, &wrong_campaign, Status::Fail, "EDITION_APPROVED");
    spec["editions"][0]["frames"] = json!(287999);
    check(&cut, &spec, Status::Fail, "EDITION_DURATION");
    spec["editions"][0]["frames"] = json!(288000);
    for (approval, status, reason) in [
        ("pending", Status::Unknown, "EDITION_PENDING"),
        (
            "currentRequired",
            Status::Unknown,
            "EDITION_CURRENT_REQUIRED",
        ),
        ("changesRequested", Status::Fail, "EDITION_REJECTED"),
    ] {
        spec["editions"][0]["approval"] = json!(approval);
        check(&cut, &spec, status, reason);
    }
    spec["editions"] = json!([spec["editions"][0], spec["editions"][0]]);
    assert!(Brief::decode(spec.to_string().as_bytes()).is_err());
    spec["editions"] = json!([]);
    assert!(Brief::decode(spec.to_string().as_bytes()).is_err());
}
