mod support;
use externalize_core::Network;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use stellar_xdr::*;
use stemproof_audio::recipe::Recipe;
use stemproof_package::{
    evidence::Evidence, grant, limits, manifest::Manifest, multitrack, riff, scalars::*,
};
use stemproof_verification::{
    backup,
    brief::Brief,
    campaign,
    certificate::authenticate,
    envelope,
    findings::{Check, Status},
    permissions::{self, Delivery},
    policy::{self, Policy},
    proof_shape::Problem,
    reproduce::{self, AudioError},
    review::review,
    scope, settlement,
};
use support::*;

fn file(path: &str) -> Vec<u8> {
    std::fs::read(format!("../../fixtures/{path}")).unwrap()
}

fn is_approved_manifest(value: &Value) -> Manifest {
    Manifest::decode(value["manifest"].to_string().as_bytes()).unwrap()
}

#[test]
fn backup_rejects_limits_versions_and_unknown_manifest_schema() {
    let wav = file("masters/a.wav");
    let (_, payload) = riff::read(&wav).unwrap();
    let payload = payload.unwrap();
    let e = Evidence::parse(payload).unwrap();
    let oversized = vec![0u8; limits::EVIDENCE + 1];
    let exact = vec![0u8; limits::EVIDENCE];
    assert_eq!(backup::select(Some(&oversized), None).err(), Some("LIMIT"));
    assert_eq!(
        backup::select(Some(payload), Some(&oversized)).err(),
        Some("LIMIT")
    );
    assert_eq!(backup::select(None, Some(&exact)).err(), Some("BAD_STPF"));
    assert_eq!(
        backup::select(Some(payload), Some(&exact)).err(),
        Some("BACKUP_CONFLICT")
    );
    assert_eq!(
        backup::select(Some(b"STPF\x02\0\0"), None).err(),
        Some("UNSUPPORTED_VERSION")
    );
    let mut unsupported: Value = serde_json::from_slice(e.manifest).unwrap();
    unsupported["schema"] = json!("stemproof/manifest/3");
    let unsupported = serde_json::to_vec(&unsupported).unwrap();
    let evidence = Evidence {
        manifest: &unsupported,
        sources: e.sources,
        proof: e.proof,
    };
    let raw = evidence.encode().unwrap();
    assert_eq!(
        backup::select(Some(&raw), None).err(),
        Some("UNSUPPORTED_VERSION")
    );
    let evidence = Evidence {
        manifest: b"{}",
        sources: e.sources,
        proof: e.proof,
    };
    let raw = evidence.encode().unwrap();
    assert_eq!(backup::select(Some(&raw), None).err(), Some("BAD_MANIFEST"));
}

#[test]
fn brief_rejects_duplicate_edition_labels_and_marks_missing_edition() {
    let base: Value = serde_json::from_slice(&file("briefs/a.json")).unwrap();
    let mut spec = base.clone();
    spec["schema"] = json!("stemproof/brief/2");
    let edition = |label: &str, hex_digest: String| {
        json!({
            "label": label,
            "editionDigest": hex_digest,
            "frames": 2,
            "approval": "approved",
        })
    };
    spec["editions"] = json!([
        edition("Same", "11".repeat(32)),
        edition(" Same ", "22".repeat(32)),
    ]);
    assert_eq!(
        Brief::decode(spec.to_string().as_bytes()).err(),
        Some("BAD_BRIEF")
    );
    spec["editions"] = json!([edition("Same", "11".repeat(32))]);
    let report = review(
        &file("tampered/sample.wav"),
        None,
        spec.to_string().as_bytes(),
        &file("trust/policy.json"),
        &file("trust/validators.toml"),
    );
    assert_eq!(report.overall, Status::Fail);
    assert!(report.findings.iter().any(|f| {
        f.check == Check::Edition
            && f.status == Status::Unknown
            && f.reason.as_str() == "EDITION_UNAVAILABLE"
    }));
}

#[test]
fn campaign_scope_checks_editor_required_flags_brief_and_review() {
    let cases: Value = serde_json::from_slice(&file("vectors/signing.json")).unwrap();
    let fresh = || {
        let mut m = is_approved_manifest(&cases[0]);
        let editor = key();
        m.edition.editor = Fixed(editor.verifying_key().to_bytes());
        for t in &mut m.private_terms {
            t.editor = m.edition.editor;
        }
        (m, editor)
    };
    let (mut m, editor) = fresh();
    sign_grants(&mut m, &editor);
    let b = brief(&m);
    assert_eq!(campaign::scope(&m, Some(&b), [2; 3]), Ok(()));

    // Change one edit at a time so a second denied bit cannot mask a missing check.
    let original = Recipe::parse(&m.edition.recipe.0).unwrap();
    let track = original.tracks[0];
    use stemproof_audio::recipe::Track;
    for (bit, edit) in [
        (4, Track { from: 1, ..track }),
        (4, Track { to: 1, ..track }),
        (8, Track { start: 1, ..track }),
        (16, Track { gain: 1, ..track }),
        (
            32,
            Track {
                mute: true,
                ..track
            },
        ),
        (32, Track { gain: 0, ..track }),
    ] {
        let mut edited = m.clone();
        edited.private_terms[0].flags &= !bit;
        sign_grants(&mut edited, &editor);
        assert_eq!(campaign::scope(&edited, Some(&b), [2; 3]), Ok(()));
        let mut r = original.clone();
        r.frames += edit.start;
        r.tracks[0] = edit;
        edited.edition.recipe = Fixed(r.encode());
        sign_grants(&mut edited, &editor);
        assert_eq!(
            campaign::scope(&edited, Some(&b), [2; 3]),
            Err("PERMISSION_DENIED"),
            "{edit:?}"
        );
        edited.private_terms[0].flags |= bit;
        sign_grants(&mut edited, &editor);
        assert_eq!(campaign::scope(&edited, Some(&b), [2; 3]), Ok(()));
    }
    let mut recut = m.clone();
    let mut r = original;
    r.kind = 1;
    recut.edition.recipe = Fixed(r.encode());
    sign_grants(&mut recut, &editor);
    assert_eq!(campaign::scope(&recut, Some(&b), [2; 3]), Ok(()));
    // Recut permission does not waive a separate edit restriction.
    recut.private_terms[0].flags &= !16;
    r.tracks[0].gain = 1;
    recut.edition.recipe = Fixed(r.encode());
    sign_grants(&mut recut, &editor);
    assert_eq!(
        campaign::scope(&recut, Some(&b), [2; 3]),
        Err("PERMISSION_DENIED")
    );
    let mut locked = m.clone();
    locked.private_terms[0].flags &= !64;
    for terms in &mut locked.private_terms {
        terms.initial_recipe = Some(locked.edition.recipe);
    }
    sign_grants(&mut locked, &editor);
    assert_eq!(campaign::scope(&locked, Some(&b), [2; 3]), Ok(()));
    assert_eq!(campaign::scope(&m, None, [2; 3]), Err("NO_BRIEF"));
    let mut other = brief(&m);
    other.campaign_id.0[0] ^= 1;
    assert_eq!(
        campaign::scope(&m, Some(&other), [2; 3]),
        Err("CAMPAIGN_MISMATCH")
    );
    let mut expired = brief(&m);
    expired.use_at = m.private_terms[0].valid_until;
    assert_eq!(
        campaign::scope(&m, Some(&expired), [2; 3]),
        Err("OUT_OF_SCOPE")
    );

    let (mut m, editor) = fresh();
    for t in &mut m.private_terms {
        t.editor = Fixed([0; 32]);
    }
    sign_grants(&mut m, &editor);
    assert_eq!(campaign::scope(&m, Some(&b), [2; 3]), Err("WRONG_EDITOR"));

    let (mut m, editor) = fresh();
    sign_grants(&mut m, &editor);
    let mut wrong = brief(&m);
    wrong.recipient_id = Fixed([9; 32]);
    assert_eq!(
        campaign::scope(&m, Some(&wrong), [2; 3]),
        Err("RECIPIENT_MISMATCH")
    );
    wrong = brief(&m);
    wrong.use_code = 2;
    assert_eq!(
        campaign::scope(&m, Some(&wrong), [2; 3]),
        Err("OUT_OF_SCOPE")
    );

    let (mut m, editor) = fresh();
    for t in &mut m.private_terms {
        t.flags |= 128;
    }
    sign_grants(&mut m, &editor);
    assert_eq!(
        campaign::scope(&m, Some(&brief(&m)), [2; 3]),
        Err("REVIEW_TERMS")
    );
}

#[test]
fn permissions_reports_recipe_faults_and_track_range() {
    let cases: Value = serde_json::from_slice(&file("vectors/signing.json")).unwrap();
    let m = is_approved_manifest(&cases[0]);
    let rows = permissions::check(&m, [1, 3, 3], Delivery::Private);
    assert!(rows.iter().any(|f| {
        f.reason.as_str() == "TRACK_RANGE"
            && f.target == stemproof_verification::findings::Target::Slot(0)
    }));
    let mut broken = m.clone();
    broken.edition.recipe = Fixed([0; 57]);
    let rows = permissions::check(&broken, [2; 3], Delivery::Private);
    assert!(
        rows.iter()
            .any(|f| f.check == Check::Scope && f.reason.as_str() == "RECIPE_VERSION")
    );
}

#[test]
fn policy_decoding_validation_and_enrollment_cover_failure_modes() {
    let policy_bytes = file("trust/policy.json");
    let validators = file("trust/validators.toml");
    let snapshot: Value = serde_json::from_slice(&policy_bytes).unwrap();

    let mut with_null_payout = snapshot.clone();
    with_null_payout["signers"][3]["payout"] = Value::Null;
    assert_eq!(
        policy::read(with_null_payout.to_string().as_bytes(), &validators).err(),
        Some("BAD_POLICY")
    );

    let invalid_validators = String::from_utf8(validators.clone()).unwrap().replace(
        "GCUCJTIYXSOXKBSNFGNFWW5MUQ54HKRPGJUTQFJ5RQXZXNOLNXYDHRAP",
        "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    );
    let mut bad_roster = snapshot.clone();
    bad_roster["validatorFileSha256"] =
        json!(hex::encode(Sha256::digest(invalid_validators.as_bytes())));
    assert_eq!(
        policy::read(
            bad_roster.to_string().as_bytes(),
            invalid_validators.as_bytes()
        )
        .err(),
        Some("BAD_VALIDATORS")
    );

    assert_eq!(
        policy::read(&vec![b' '; limits::RECORD + 1], &validators).err(),
        Some("LIMIT")
    );
    let mut wrong_asset = snapshot.clone();
    wrong_asset["nativeSac"] = snapshot["checkout"].clone();
    assert_eq!(
        policy::read(wrong_asset.to_string().as_bytes(), &validators).err(),
        Some("WRONG_ASSET")
    );

    let mut deployment = snapshot.clone();
    deployment["schema"] = json!("stemproof/deployment/1");
    deployment.as_object_mut().unwrap().remove("signers");
    deployment
        .as_object_mut()
        .unwrap()
        .remove("validatorFileSha256");
    let roster = json!({"schema": "stemproof/roster/1", "signers": snapshot["signers"]});
    let padded = |mut bytes: Vec<u8>| {
        bytes.resize(limits::RECORD, b' ');
        bytes
    };
    let d = padded(serde_json::to_vec(&deployment).unwrap());
    let r = padded(serde_json::to_vec(&roster).unwrap());
    let v = padded(validators.clone());
    let full = padded(policy::enroll(&d, &r, &v).unwrap());
    policy::read(&full, &v).unwrap();
    assert_eq!(policy::read(&[], &v).err(), Some("NO_POLICY"));
    assert_eq!(policy::read(&full, &[]).err(), Some("NO_POLICY"));
    let over = vec![b' '; limits::RECORD + 1];
    assert_eq!(policy::read(&full, &over).err(), Some("LIMIT"));
    assert_eq!(policy::enroll(&d, &over, &v).err(), Some("LIMIT"));
    assert_eq!(policy::enroll(&d, &r, &over).err(), Some("LIMIT"));
    let enrolled = policy::enroll(
        deployment.to_string().as_bytes(),
        roster.to_string().as_bytes(),
        &validators,
    )
    .unwrap();
    let read: Policy = policy::read(&enrolled, &validators).unwrap();
    assert_eq!(read.signers.len(), 4);

    for (field, invalid) in [
        ("schema", json!("stemproof/deployment/2")),
        ("checkout", json!(Address::<true>([0; 32]))),
        ("deploymentWasmHash", json!("00".repeat(32))),
    ] {
        let mut changed = deployment.clone();
        changed[field] = invalid;
        assert_eq!(
            policy::enroll(&serde_json::to_vec(&changed).unwrap(), &r, &validators).err(),
            Some("BAD_DEPLOYMENT"),
            "{field}"
        );
    }
    let bad_roster = json!({"schema": "stemproof/roster/2", "signers": snapshot["signers"]});
    assert_eq!(
        policy::enroll(
            deployment.to_string().as_bytes(),
            bad_roster.to_string().as_bytes(),
            &validators
        )
        .err(),
        Some("BAD_ROSTER")
    );
    assert_eq!(
        policy::enroll(
            &vec![b' '; limits::RECORD + 1],
            roster.to_string().as_bytes(),
            &validators
        )
        .err(),
        Some("LIMIT")
    );
}

#[test]
fn review_reports_audio_and_missing_proof_variants() {
    let wav = file("masters/a.wav");
    let (pcm, payload) = riff::read(&wav).unwrap();
    let e = Evidence::parse(payload.unwrap()).unwrap();
    let manifest: Value = serde_json::from_slice(e.manifest).unwrap();
    let build = |manifest_bytes: &[u8], sources: [&[u8]; 3], proof: &[u8]| {
        let evidence = Evidence {
            manifest: manifest_bytes,
            sources,
            proof,
        };
        riff::write(pcm, Some(&evidence.encode().unwrap())).unwrap()
    };
    let brief = file("briefs/a.json");
    let policy = file("trust/policy.json");
    let validators = file("trust/validators.toml");

    let mut bad_recipe = manifest.clone();
    let recipe_hex = bad_recipe["edition"]["recipe"].as_str().unwrap();
    let mut recipe = Recipe::parse(&hex::decode(recipe_hex).unwrap()).unwrap();
    recipe.frames = 800_000;
    recipe.tracks[0].to = 720_001;
    bad_recipe["edition"]["recipe"] = json!(hex::encode(recipe.encode()));
    let bad_recipe = serde_json::to_vec(&bad_recipe).unwrap();
    let report = review(
        &build(&bad_recipe, e.sources, e.proof),
        None,
        &brief,
        &policy,
        &validators,
    );
    assert!(
        report.findings.iter().any(|f| {
            f.check == Check::Audio && f.status == Status::Fail && f.reason.as_str() == "BAD_RECIPE"
        }),
        "{:?}",
        report.findings
    );

    let mut bad_master = manifest.clone();
    bad_master["edition"]["masterDigest"] = json!("00".repeat(32));
    let bad_master = serde_json::to_vec(&bad_master).unwrap();
    let report = review(
        &build(&bad_master, e.sources, e.proof),
        None,
        &brief,
        &policy,
        &validators,
    );
    assert!(report.findings.iter().any(|f| {
        f.check == Check::Audio
            && f.status == Status::Fail
            && f.reason.as_str() == "MASTER_MISMATCH"
    }));

    let changed_source = [3u8, 0, 255, 255];
    let report = review(
        &build(
            e.manifest,
            [&changed_source, e.sources[1], e.sources[2]],
            e.proof,
        ),
        None,
        &brief,
        &policy,
        &validators,
    );
    assert!(report.findings.iter().any(|f| {
        f.check == Check::Audio
            && f.status == Status::Fail
            && f.reason.as_str() == "SOURCE_MISMATCH"
            && f.target == stemproof_verification::findings::Target::Slot(0)
    }));

    let report = review(
        &build(e.manifest, e.sources, &[]),
        None,
        &brief,
        &policy,
        &validators,
    );
    assert!(report.findings.iter().any(|f| {
        f.check == Check::Settlement
            && f.status == Status::Unknown
            && f.reason.as_str() == "PROOF_INCOMPLETE"
    }));
}

#[test]
fn reproduce_reports_master_source_and_recipe_faults() {
    let cases: Value = serde_json::from_slice(&file("vectors/signing.json")).unwrap();
    let m = is_approved_manifest(&cases[0]);
    let sources: [&[u8]; 3] = [&[0, 0, 255, 255], &[1, 0, 255, 255], &[2, 0, 255, 255]];
    let pcm = [3u8, 0, 3, 0, 253, 255, 253, 255];
    let mut changed = m.clone();
    changed.edition.master_digest.0[0] ^= 1;
    assert_eq!(
        reproduce::reproduce(&changed, sources, &pcm),
        Err(AudioError::Master)
    );
    assert_eq!(
        reproduce::reproduce_with_digest(&m, sources, &pcm, [0; 32]),
        Err(AudioError::Master)
    );
    let bad_sources = [&[9u8, 0, 1, 0][..], sources[1], sources[2]];
    assert_eq!(
        reproduce::reproduce(&m, bad_sources, &pcm),
        Err(AudioError::Source(0))
    );
    let mut bad_recipe = m.clone();
    let mut recipe = Recipe::parse(&m.edition.recipe.0).unwrap();
    recipe.tracks[0].to = 3;
    bad_recipe.edition.recipe = Fixed(recipe.encode());
    assert_eq!(
        reproduce::reproduce(&bad_recipe, sources, &pcm),
        Err(AudioError::Recipe)
    );
}

#[test]
fn envelope_matches_rejects_non_tx_conditions_and_operation_shapes() {
    let cases: Value = serde_json::from_slice(&file("vectors/signing.json")).unwrap();
    let m = is_approved_manifest(&cases[0]);
    let p = &m.purchase;
    let wrap = |cond: Preconditions, operations: Vec<Operation>| {
        TransactionEnvelope::Tx(TransactionV1Envelope {
            signatures: vec![DecoratedSignature::default()].try_into().unwrap(),
            tx: Transaction {
                source_account: MuxedAccount::Ed25519(Uint256(p.payer.0)),
                seq_num: SequenceNumber(2),
                cond,
                ext: TransactionExt::V1(Default::default()),
                operations: operations.try_into().unwrap(),
                ..Default::default()
            },
        })
    };
    let invoke = envelope::invocation(p);
    let op = Operation {
        source_account: None,
        body: OperationBody::InvokeHostFunction(invoke),
    };
    let time = Preconditions::Time(TimeBounds {
        min_time: TimePoint(1),
        max_time: TimePoint(10),
    });
    assert!(envelope::matches(
        p,
        &wrap(time.clone(), vec![op.clone()]),
        5
    ));
    assert!(!envelope::matches(
        p,
        &wrap(Preconditions::None, vec![op.clone()]),
        5
    ));
    assert!(!envelope::matches(p, &wrap(time, vec![]), 5));
    let v0: TransactionEnvelope = TransactionEnvelope::TxV0(Default::default());
    assert!(!envelope::matches(p, &v0, 5));
}

#[test]
fn certificate_enforces_bounds_and_network_mismatch() {
    let upstream_bytes = file("receipts/upstream/bundle-65802222.json");
    let upstream_trust_bytes = file("receipts/upstream/public.toml");
    let upstream_raw = std::str::from_utf8(&upstream_bytes).unwrap();
    let upstream_trust = std::str::from_utf8(&upstream_trust_bytes).unwrap();
    assert_eq!(
        authenticate(
            upstream_raw.as_bytes(),
            &vec![b' '; limits::RECORD + 1],
            &Network::public()
        )
        .err(),
        Some(Problem::Limit)
    );
    let mut proof: Value = serde_json::from_slice(&file("receipts/a/proof.json")).unwrap();
    proof["claims"][0]["return_value"] = json!("A".repeat(4097));
    assert_eq!(
        authenticate(
            proof.to_string().as_bytes(),
            &file("trust/validators.toml"),
            &Network::testnet()
        )
        .err(),
        Some(Problem::Limit)
    );
    let changed = upstream_raw.replace(
        "Public Global Stellar Network ; September 2015",
        "Test SDF Network ; September 2015",
    );
    assert_eq!(
        authenticate(
            changed.as_bytes(),
            upstream_trust.as_bytes(),
            &Network::public()
        )
        .err(),
        Some(Problem::Network)
    );
}

#[test]
fn settlement_covers_policy_dates_envelope_and_network_paths() {
    const POLICY: &[u8] = include_bytes!("../../../fixtures/trust/policy.json");
    const VALIDATORS: &[u8] = include_bytes!("../../../fixtures/trust/validators.toml");
    const EPOCH: &str = "testnet-p30-20261218-v2-1";
    let order: Value = serde_json::from_slice(&file("receipts/a/order.json")).unwrap();
    let p: grant::Purchase = serde_json::from_value(order["purchase"].clone()).unwrap();
    let tx: stemproof_package::scalars::Hash =
        serde_json::from_value(order["transactionHash"].clone()).unwrap();
    let raw = file("receipts/a/proof.json");
    let original = settlement::verify(&p, tx, &raw, POLICY, VALIDATORS, EPOCH).unwrap();
    let close = original.purchased_at;
    assert_eq!(
        settlement::verify(&p, tx, &raw, POLICY, VALIDATORS, "wrong-epoch").unwrap_err(),
        "POLICY_MISMATCH"
    );
    assert_eq!(
        settlement::verify(
            &p,
            tx,
            &file("receipts/upstream/bundle-65802222.json"),
            POLICY,
            VALIDATORS,
            EPOCH
        )
        .unwrap_err(),
        "NETWORK_MISMATCH"
    );

    let arrangement: multitrack::Manifest =
        serde_json::from_slice(&file("receipts/arrangement/manifest.json")).unwrap();
    let mut purchase = arrangement.purchase.clone();
    purchase.checkout = Address([9; 32]);
    let mut arrangement_policy =
        policy::read(&file("receipts/arrangement/policy.json"), VALIDATORS).unwrap();
    arrangement_policy.epoch = "unused".into();
    assert_eq!(
        settlement::verify_licenses(
            &purchase,
            arrangement.edition.transaction_hash,
            &file("receipts/arrangement/proof.json"),
            &arrangement_policy,
            VALIDATORS
        )
        .unwrap_err(),
        "POLICY_MISMATCH"
    );

    let wav = file("masters/a.wav");
    let (_, payload) = riff::read(&wav).unwrap();
    let evidence = Evidence::parse(payload.unwrap()).unwrap();
    let mut m = Manifest::decode(evidence.manifest).unwrap();
    let editor = key();
    m.edition.editor = Fixed(editor.verifying_key().to_bytes());
    for t in &mut m.private_terms {
        t.editor = m.edition.editor;
        t.flags |= 64;
        t.initial_recipe = None;
    }
    // Date bounds are checked before transaction inclusion.
    for (from, until, expected) in [
        (close + 1, u64::MAX, "NOT_YET_VALID"),
        // A grant starting at close passes the time check. Its altered envelope must still fail.
        (close, close + 1, "WRONG_ORDER"),
        (1, close, "EXPIRED"),
    ] {
        let mut dated = m.clone();
        for item in &mut dated.purchase.items {
            item.valid_from = Decimal(from);
            item.valid_until = Decimal(until);
        }
        sign_grants(&mut dated, &editor);
        assert_eq!(
            settlement::verify(&dated.purchase, tx, &raw, POLICY, VALIDATORS, EPOCH).unwrap_err(),
            expected
        );
    }
    let mut wrong = m.clone();
    for item in &mut wrong.purchase.items {
        item.price = Decimal(item.price.0 + 1);
    }
    sign_grants(&mut wrong, &editor);
    assert_eq!(
        settlement::verify(&wrong.purchase, tx, &raw, POLICY, VALIDATORS, EPOCH).unwrap_err(),
        "WRONG_ORDER"
    );
    let _ = scope::check;
}
