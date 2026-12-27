use std::fs::read;
use stemproof_audio::arrangement::Arrangement;
use stemproof_package::{
    multitrack::{Sidecar, unpack_sources},
    riff, wav,
};
use stemproof_verification::{
    findings::{Check, Status},
    multitrack::{review, verify},
    review::review as unified_review,
};

fn file(path: &str) -> Vec<u8> {
    read(format!("../../fixtures/{path}")).unwrap()
}

fn packed() -> Vec<u8> {
    let catalog: serde_json::Value =
        serde_json::from_slice(&file("arrangement-catalog.json")).unwrap();
    let rows = catalog.as_array().unwrap();
    let mut out = vec![rows.len() as u8];
    for row in rows {
        let wav_bytes = file(row["audio"].as_str().unwrap());
        let (pcm, channels) = match wav::source(&wav_bytes) {
            Ok(mono) => (mono.bytes().to_vec(), 1u8),
            Err(_) => {
                let (stereo, extra) = riff::read(&wav_bytes).unwrap();
                assert!(extra.is_none());
                assert_eq!(
                    hex::encode(stemproof_audio::pcm::stereo(stereo).unwrap().digest()),
                    row["grant"]["source"].as_str().unwrap()
                );
                (stereo.to_vec(), 2u8)
            }
        };
        out.push(channels);
        out.extend((pcm.len() as u32).to_le_bytes());
        out.extend(pcm);
    }
    out
}

fn base() -> (Vec<u8>, Vec<u8>, Vec<u8>) {
    let manifest = file("receipts/arrangement/manifest.json");
    let packed = packed();
    let model: serde_json::Value = serde_json::from_slice(&manifest).unwrap();
    let recipe = hex::decode(model["edition"]["recipe"].as_str().unwrap()).unwrap();
    let arrangement = Arrangement::parse(&recipe).unwrap();
    let sources = unpack_sources(&packed).unwrap();
    let (pcm, _) = arrangement.render(&sources).unwrap();
    let master = riff::write(&pcm, None).unwrap();
    let sidecar =
        Sidecar::encode(&manifest, &packed, &file("receipts/arrangement/proof.json")).unwrap();
    (master, sidecar, packed)
}

#[test]
fn inline_keys_remain_verifiable_without_a_registry_or_a_newer_policy() {
    use ed25519_dalek::{Signer, SigningKey};
    use ml_dsa::{Keypair, MlDsa44};
    use stemproof_package::{
        digest,
        grant::RecordingGrant,
        multitrack::Manifest,
        pq_tables::{CTX_STANDING_GRANT, PqKeyEntry},
        scalars::Fixed,
        signatures::{wallet_message, wallet_pq_bind_message},
    };
    // Sign an isolated arrangement. A grant can pass independently of payment.
    let (master, _, packed) = base();
    let mut m: Manifest =
        serde_json::from_slice(&file("receipts/arrangement/manifest.json")).unwrap();
    let editor = SigningKey::from_bytes(&[71; 32]);
    let artist = SigningKey::from_bytes(&[72; 32]);
    let pq = ml_dsa::SigningKey::<MlDsa44>::from_seed(&[73; 32].into());
    let key = pq.verifying_key().encode().into();
    let id = PqKeyEntry::compute_key_id(&key);
    m.schema = "stemproof/manifest/4".into();
    m.edition.editor = Fixed(editor.verifying_key().to_bytes());
    let p = &mut m.purchase;
    p.asset = Some(p.native_sac);
    p.inline_pq_keys.push(Fixed(key));
    let musician = Fixed(artist.verifying_key().to_bytes());
    let binding = wallet_pq_bind_message(&p.network_id.0, &p.checkout.0, &musician.0, &id);
    for (i, terms) in m.private_terms.iter_mut().enumerate() {
        terms.editor = m.edition.editor;
        let mut item = p.items[i].clone();
        item.musician = musician;
        item.terms = digest::terms_for(terms, true);
        item.pq_key_id = Some(Fixed(id));
        item.inline_pq_index = Some(0);
        item.wallet_pq_binding_sig = Some(Fixed(artist.sign(&binding.0).to_bytes()));
        let grant = RecordingGrant::new(p, &item).digest();
        item.grant_signature = Fixed(
            artist
                .sign(&wallet_message(grant, "publish stem").0)
                .to_bytes(),
        );
        item.pq_sig = Some(Box::new(Fixed(
            pq.expanded_key()
                .sign_deterministic(&grant.0, CTX_STANDING_GRANT)
                .unwrap()
                .encode()
                .into(),
        )));
        p.items[i] = item;
    }
    m.edition.signature = Fixed(editor.sign(&m.edition_digest().unwrap().0).to_bytes());
    let check = |m: &Manifest| {
        review(
            &master,
            &raw_sidecar(&serde_json::to_vec(m).unwrap(), &packed, b"{}"),
            &[],
            &[],
            &[],
        )
    };
    let result = check(&m);
    assert_eq!(result.schema, "stemproof/review/2");
    assert_review(&result, Check::Signatures, "PQ_MATCH");
    assert_eq!(result.context.pq_key_ids, Some(vec![hex::encode(id)]));
    assert_ne!(result.overall, Status::Pass);
    m.purchase.inline_pq_keys[0].0[0] ^= 1;
    assert_review(&check(&m), Check::Signatures, "BAD_GRANT");
}

#[test]
fn multitrack_review_rejects_truncated_pq_evidence() {
    let (master, mut backup, _) = base();
    backup.extend_from_slice(b"PQSG");
    let result = unified_review(&master, Some(&backup), &[], &[], &[]);
    assert_review(&result, Check::Signatures, "PQ_MISMATCH");
    assert_eq!(result.overall, Status::Fail);
}

fn raw_sidecar(manifest: &[u8], packed: &[u8], proof: &[u8]) -> Vec<u8> {
    let mut out = b"STPF\x02".to_vec();
    out.extend((manifest.len() as u32).to_le_bytes());
    out.extend(manifest);
    out.extend(packed);
    out.extend((proof.len() as u32).to_le_bytes());
    out.extend(proof);
    out
}

fn mutate_manifest(raw: &[u8], f: impl FnOnce(&mut serde_json::Value)) -> Vec<u8> {
    let mut value: serde_json::Value = serde_json::from_slice(raw).unwrap();
    f(&mut value);
    serde_json::to_vec(&value).unwrap()
}

fn assert_review(report: &stemproof_verification::review::Report, check: Check, reason: &str) {
    assert!(
        report
            .findings
            .iter()
            .any(|finding| finding.check == check && finding.reason.as_str() == reason),
        "missing {check:?} {reason}: {:?}",
        report.findings
    );
}

#[test]
fn licensed_arrangement_review_and_delivery_verification_are_native() {
    let (master, sidecar, _) = base();
    let brief = file("receipts/arrangement/brief.json");
    let policy = file("receipts/arrangement/policy.json");
    let validators = file("trust/validators.toml");

    let ledger = verify(&master, &sidecar, &brief, &policy, &validators).unwrap();
    assert_eq!(ledger, 6334243);

    let direct = review(&master, &sidecar, &brief, &policy, &validators);
    assert_eq!(direct.schema, "stemproof/review/1");
    assert_eq!(direct.overall, Status::Pass);
    assert_eq!(direct.context.ledger, Some(6334243));
    assert_eq!(direct.context.transfers.as_ref().unwrap().len(), 4);
    assert!(direct.manifest.is_none());

    // The unified entry point dispatches STPF v2 sidecars to arrangement review.
    let unified = unified_review(&master, Some(&sidecar), &brief, &policy, &validators);
    assert_eq!(unified.overall, Status::Pass);
    assert_eq!(unified.context.order_digest, direct.context.order_digest);

    let mismatch = review(
        &master,
        &sidecar,
        &file("briefs/b.json"),
        &policy,
        &validators,
    );
    assert_eq!(mismatch.overall, Status::Fail);
    assert_review(&mismatch, Check::Scope, "CAMPAIGN_MISMATCH");
    assert_review(&mismatch, Check::Settlement, "TRANSFERS_MATCH");
    assert_eq!(
        verify(
            &master,
            &sidecar,
            &file("briefs/b.json"),
            &policy,
            &validators
        )
        .unwrap_err(),
        "CAMPAIGN_MISMATCH"
    );

    let unknown = review(&master, &sidecar, &[], &[], &[]);
    assert_eq!(unknown.overall, Status::Unknown);
    assert_review(&unknown, Check::Scope, "NO_BRIEF");
    assert_review(&unknown, Check::Settlement, "NO_POLICY");

    let bad_brief = review(&master, &sidecar, b"{}", &policy, &validators);
    assert_eq!(bad_brief.overall, Status::Fail);
    assert_review(&bad_brief, Check::Scope, "BAD_BRIEF");

    let missing_validators = review(&master, &sidecar, &brief, &policy, b"{}");
    assert_eq!(missing_validators.overall, Status::Fail);
    assert_review(&missing_validators, Check::Settlement, "VALIDATOR_MISMATCH");
}

#[test]
fn arrangement_audio_and_sidecar_failures_are_classified() {
    let (master, sidecar, packed) = base();
    let brief = file("receipts/arrangement/brief.json");
    let policy = file("receipts/arrangement/policy.json");
    let validators = file("trust/validators.toml");
    let proof = file("receipts/arrangement/proof.json");
    let manifest = file("receipts/arrangement/manifest.json");

    // A manifest pointer identifies participating slots but is not a verified PQ signature.
    let declared = mutate_manifest(&manifest, |m| {
        m["pq"] = serde_json::json!({
            "algorithm": "ML-DSA-44",
            "pqkgSha256": "01".repeat(32),
            "pqsgSha256": "02".repeat(32),
            "grantKeyIds": [null, "03".repeat(32), null, "04".repeat(32)]
        });
    });
    let annotated = Sidecar::encode(&declared, &packed, &proof).unwrap();
    let report = review(&master, &annotated, &brief, &policy, &validators);
    assert_eq!(report.context.pq_algorithm.as_deref(), Some("ML-DSA-44"));
    assert_eq!(
        report.context.pq_key_ids,
        Some(vec!["03".repeat(32), "04".repeat(32)])
    );
    assert!(
        !report
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "PQ_MATCH")
    );

    let mut tampered = master.clone();
    tampered[44] ^= 1;
    let report = review(&tampered, &sidecar, &brief, &policy, &validators);
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Audio, "MASTER_MISMATCH");

    let short = riff::write(&master[44..master.len() - 4], None).unwrap();
    let report = review(&short, &sidecar, &brief, &policy, &validators);
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Audio, "MASTER_MISMATCH");

    let ambiguous = riff::write(&master[44..], Some(b"extra")).unwrap();
    let report = review(&ambiguous, &sidecar, &brief, &policy, &validators);
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Structure, "AMBIGUOUS_EVIDENCE");

    let bad_backup = review(&master, b"", &brief, &policy, &validators);
    assert_eq!(bad_backup.overall, Status::Fail);
    assert_review(&bad_backup, Check::Structure, "BAD_STPF");

    // A source changed inside the sidecar is an audio classification.
    let mut changed = packed.clone();
    changed[6] ^= 1;
    let report = review(
        &master,
        &raw_sidecar(&manifest, &changed, &proof),
        &brief,
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Audio, "SOURCE_MISMATCH");

    let changed_terms = mutate_manifest(&manifest, |m| {
        m["privateTerms"][0]["agreement"] = serde_json::json!("changed");
    });
    let report = review(
        &master,
        &raw_sidecar(&changed_terms, &packed, &proof),
        &brief,
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Signatures, "TERMS_CHANGED");

    let changed_grant = mutate_manifest(&manifest, |m| {
        m["purchase"]["items"][0]["grantSignature"] = serde_json::json!("00".repeat(64));
    });
    let report = review(
        &master,
        &raw_sidecar(&changed_grant, &packed, &proof),
        &brief,
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Signatures, "BAD_GRANT");

    let changed_edition = mutate_manifest(&manifest, |m| {
        m["edition"]["signature"] = serde_json::json!("00".repeat(64));
    });
    let report = review(
        &master,
        &raw_sidecar(&changed_edition, &packed, &proof),
        &brief,
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Signatures, "BAD_EDITION_SIGNATURE");

    let missing_schema = mutate_manifest(&manifest, |m| {
        m["schema"] = serde_json::json!("stemproof/manifest/4");
    });
    let report = review(
        &master,
        &raw_sidecar(&missing_schema, &packed, &proof),
        &brief,
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Structure, "BAD_MANIFEST");

    let report = review(
        &master,
        &raw_sidecar(&manifest, &packed, &[]),
        &brief,
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Unknown);
    assert_review(&report, Check::Settlement, "PROOF_INCOMPLETE");

    let bad_wav = review(b"not", &sidecar, &brief, &policy, &validators);
    assert_eq!(bad_wav.overall, Status::Fail);
    assert_review(&bad_wav, Check::Structure, "BAD_RIFF");

    let wrong_editor = mutate_manifest(&manifest, |m| {
        m["edition"]["editor"] = serde_json::json!("00".repeat(32));
    });
    let report = review(
        &master,
        &raw_sidecar(&wrong_editor, &packed, &proof),
        &brief,
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Scope, "WRONG_EDITOR");

    let arrangement_mismatch = mutate_manifest(&manifest, |m| {
        m["privateTerms"][0]["initialRecipe"] = serde_json::json!("11".repeat(32));
    });
    let report = review(
        &master,
        &raw_sidecar(&arrangement_mismatch, &packed, &proof),
        &brief,
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Scope, "ARRANGEMENT_MISMATCH");
}

#[test]
fn arrangement_scope_distinguishes_recipient_and_use_window() {
    let (master, sidecar, _) = base();
    let policy = file("receipts/arrangement/policy.json");
    let validators = file("trust/validators.toml");
    let brief: serde_json::Value =
        serde_json::from_slice(&file("receipts/arrangement/brief.json")).unwrap();

    let mut wrong_recipient = brief.clone();
    wrong_recipient["recipientId"] = serde_json::json!("00".repeat(32));
    let report = unified_review(
        &master,
        Some(&sidecar),
        &serde_json::to_vec(&wrong_recipient).unwrap(),
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Scope, "RECIPIENT_MISMATCH");

    let mut wrong_window = brief;
    wrong_window["useAt"] = serde_json::json!("1");
    let report = unified_review(
        &master,
        Some(&sidecar),
        &serde_json::to_vec(&wrong_window).unwrap(),
        &policy,
        &validators,
    );
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Scope, "OUT_OF_SCOPE");

    // Flipping a PCM sample without changing header/sidecar triggers MASTER_MISMATCH or PCM_MISMATCH.
    let mut altered = master.clone();
    altered[44] ^= 1;
    let report = unified_review(&altered, Some(&sidecar), &[], &policy, &validators);
    assert_eq!(report.overall, Status::Fail);
    assert_review(&report, Check::Audio, "MASTER_MISMATCH");
}
