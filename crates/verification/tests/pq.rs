use ed25519_dalek::{Signer, SigningKey as EdSigningKey};
use ml_dsa::{Keypair, MlDsa44, SigningKey as MlSigningKey};
use stemproof_package::{
    limits,
    pq_tables::{
        ALG_ML_DSA_44, CTX_EDITION, CTX_ID_EDITION, CTX_ID_STANDING_GRANT, CTX_PQ_KEY_POP,
        CTX_STANDING_GRANT, PqKeyEntry, PqKeyTable, PqManifestRef, PqSigEntry, PqSigTable,
        SIG_KIND_EDITION, SIG_KIND_GRANT,
    },
    scalars::Fixed,
    signatures::{pq_pop_message, wallet_pq_bind_message},
};
use stemproof_verification::{
    findings::Status,
    pq::{GrantCheckInput, HybridCheckParams, PqPolicy, verify_hybrid},
};

struct Fixture {
    net: [u8; 32],
    contract: [u8; 32],
    owner: [u8; 32],
    grant_digest: [u8; 32],
    pq_ref: PqManifestRef,
    pqkg: PqKeyTable,
    pqsg: PqSigTable,
}

fn fixture() -> Fixture {
    signed_fixture([7; 32], [8; 32], [0x42; 32], [0x24; 32])
}

fn signed_fixture(
    net: [u8; 32],
    contract: [u8; 32],
    grant_digest: [u8; 32],
    edition_digest: [u8; 32],
) -> Fixture {
    let ed_sk = EdSigningKey::from_bytes(&[12u8; 32]);
    let owner: [u8; 32] = ed_sk.verifying_key().to_bytes();
    let pq_sk = MlSigningKey::<MlDsa44>::from_seed(&[99u8; 32].into());
    let pubkey: [u8; limits::PQ_KEY_BYTES] = pq_sk.verifying_key().encode().into();
    let pq_key_id = PqKeyEntry::compute_key_id(&pubkey);
    let bind_msg = wallet_pq_bind_message(&net, &contract, &owner, &pq_key_id);
    let wallet_binding_sig = ed_sk.sign(&bind_msg.0).to_bytes();
    let pop_msg = pq_pop_message(&net, &contract, &owner, &pq_key_id);
    let pop_sig: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&pop_msg.0, CTX_PQ_KEY_POP)
        .unwrap()
        .encode()
        .into();

    let grant_sig: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&grant_digest, CTX_STANDING_GRANT)
        .unwrap()
        .encode()
        .into();
    let edition_sig: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&edition_digest, CTX_EDITION)
        .unwrap()
        .encode()
        .into();

    let pqkg = PqKeyTable {
        entries: vec![PqKeyEntry {
            pq_key_id,
            owner,
            alg_id: ALG_ML_DSA_44,
            pubkey,
            wallet_binding_sig,
            pop_sig,
        }],
    };
    let pqsg = PqSigTable {
        entries: vec![
            PqSigEntry {
                kind: SIG_KIND_GRANT,
                slot_or_edition: 0,
                pq_key_index: 0,
                context_id: CTX_ID_STANDING_GRANT,
                sig: grant_sig,
            },
            PqSigEntry {
                kind: SIG_KIND_EDITION,
                slot_or_edition: 0,
                pq_key_index: 0,
                context_id: CTX_ID_EDITION,
                sig: edition_sig,
            },
        ],
    };
    let pq_ref = PqManifestRef {
        algorithm: "ML-DSA-44".into(),
        pqkg_sha256: pqkg.digest().unwrap(),
        pqsg_sha256: pqsg.digest().unwrap(),
        grant_key_ids: vec![Some(Fixed(pq_key_id))],
        edition_key_id: Some(Fixed(pq_key_id)),
        edition_sig_sha256: Some(pqsg.entries[1].sig_sha256()),
    };
    Fixture {
        net,
        contract,
        owner,
        grant_digest,
        pq_ref,
        pqkg,
        pqsg,
    }
}

#[test]
fn hybrid_pq_match_tamper_unbound_and_missing() {
    let Fixture {
        net,
        contract,
        owner,
        grant_digest,
        pq_ref,
        pqkg,
        pqsg,
    } = fixture();
    let edition_digest = Fixed([0x24u8; 32]);
    let grants = [GrantCheckInput {
        slot: 0,
        musician: owner,
        is_private: false,
        pq_digest: Fixed(grant_digest),
    }];

    let ok = verify_hybrid(HybridCheckParams {
        network_id: &net,
        contract_id: &contract,
        pq_ref: Some(&pq_ref),
        pqkg: Some(&pqkg),
        pqsg: Some(&pqsg),
        grants: &grants,
        edition_editor: owner,
        edition_digest,
        policy: PqPolicy::RequiredHybrid,
    });
    assert_eq!(ok.algorithm.as_deref(), Some("ML-DSA-44"));
    assert_eq!(ok.findings.len(), 2);
    assert!(
        ok.findings
            .iter()
            .all(|f| f.status == Status::Pass && f.reason.as_str() == "PQ_MATCH")
    );

    // Missing PQ tables under RequiredHybrid must fail closed.
    let missing_tables = verify_hybrid(HybridCheckParams {
        network_id: &net,
        contract_id: &contract,
        pq_ref: Some(&pq_ref),
        pqkg: None,
        pqsg: None,
        grants: &grants,
        edition_editor: owner,
        edition_digest,
        policy: PqPolicy::RequiredHybrid,
    });
    assert!(
        missing_tables
            .findings
            .iter()
            .any(|f| f.status == Status::Fail && f.reason.as_str() == "PQ_KEY_MISSING")
    );

    let missing = verify_hybrid(HybridCheckParams {
        network_id: &net,
        contract_id: &contract,
        pq_ref: None,
        pqkg: None,
        pqsg: None,
        grants: &grants,
        edition_editor: owner,
        edition_digest,
        policy: PqPolicy::RequiredHybrid,
    });
    assert_eq!(missing.findings[0].status, Status::Fail);
    assert_eq!(missing.findings[0].reason.as_str(), "PQ_KEY_MISSING");

    let incomplete = verify_hybrid(HybridCheckParams {
        network_id: &net,
        contract_id: &contract,
        pq_ref: Some(&pq_ref),
        pqkg: None,
        pqsg: None,
        grants: &grants,
        edition_editor: owner,
        edition_digest,
        policy: PqPolicy::OptionalHybrid,
    });
    assert_eq!(incomplete.findings[0].status, Status::Unknown);
    assert_eq!(incomplete.findings[0].reason.as_str(), "PQ_KEY_MISSING");

    let mut bad_bind_kg = pqkg.clone();
    bad_bind_kg.entries[0].wallet_binding_sig[0] ^= 1;
    let mut bad_bind_ref = pq_ref.clone();
    bad_bind_ref.pqkg_sha256 = bad_bind_kg.digest().unwrap();
    let unbound = verify_hybrid(HybridCheckParams {
        network_id: &net,
        contract_id: &contract,
        pq_ref: Some(&bad_bind_ref),
        pqkg: Some(&bad_bind_kg),
        pqsg: Some(&pqsg),
        grants: &grants,
        edition_editor: owner,
        edition_digest,
        policy: PqPolicy::RequiredHybrid,
    });
    assert!(
        unbound
            .findings
            .iter()
            .any(|f| f.status == Status::Fail && f.reason.as_str() == "PQ_KEY_UNBOUND")
    );

    let mut bad_sg = pqsg.clone();
    bad_sg.entries[0].sig[0] ^= 1;
    let mut bad_sg_ref = pq_ref.clone();
    bad_sg_ref.pqsg_sha256 = bad_sg.digest().unwrap();
    let mismatch = verify_hybrid(HybridCheckParams {
        network_id: &net,
        contract_id: &contract,
        pq_ref: Some(&bad_sg_ref),
        pqkg: Some(&pqkg),
        pqsg: Some(&bad_sg),
        grants: &grants,
        edition_editor: owner,
        edition_digest,
        policy: PqPolicy::RequiredHybrid,
    });
    assert!(
        mismatch
            .findings
            .iter()
            .any(|f| f.status == Status::Fail && f.reason.as_str() == "PQ_MISMATCH")
    );

    let private_grants = [GrantCheckInput {
        slot: 0,
        musician: owner,
        is_private: true,
        pq_digest: Fixed(grant_digest),
    }];
    let cross_ctx = verify_hybrid(HybridCheckParams {
        network_id: &net,
        contract_id: &contract,
        pq_ref: Some(&pq_ref),
        pqkg: Some(&pqkg),
        pqsg: Some(&pqsg),
        grants: &private_grants,
        edition_editor: owner,
        edition_digest,
        policy: PqPolicy::RequiredHybrid,
    });
    assert!(
        cross_ctx
            .findings
            .iter()
            .any(|f| f.status == Status::Fail && f.reason.as_str() == "PQ_MISMATCH")
    );
}

impl Fixture {
    fn check(&self, policy: PqPolicy) -> Vec<stemproof_verification::findings::Finding> {
        verify_hybrid(HybridCheckParams {
            network_id: &self.net,
            contract_id: &self.contract,
            pq_ref: Some(&self.pq_ref),
            pqkg: Some(&self.pqkg),
            pqsg: Some(&self.pqsg),
            grants: &[GrantCheckInput {
                slot: 0,
                musician: self.owner,
                is_private: false,
                pq_digest: Fixed(self.grant_digest),
            }],
            edition_editor: self.owner,
            edition_digest: Fixed([0x24; 32]),
            policy,
        })
        .findings
    }

    fn assert_rejected(&self, reason: &str, count: usize) {
        let findings = self.check(PqPolicy::OptionalHybrid);
        let failures: Vec<_> = findings
            .iter()
            .filter(|f| f.status == Status::Fail)
            .collect();
        assert_eq!(failures.len(), count, "{findings:?}");
        assert!(
            failures.iter().all(|f| f.reason.as_str() == reason),
            "{findings:?}"
        );
    }
}

#[test]
fn hybrid_checks_algorithm_and_table_digests_before_using_keys() {
    let mut f = fixture();
    f.pq_ref.algorithm = "unsupported".into();
    f.assert_rejected("PQ_MISMATCH", 1);
    f.pq_ref.algorithm = "ML-DSA-44".into();
    f.pqkg.entries[0].pop_sig[0] ^= 1;
    f.assert_rejected("PQ_MISMATCH", 1);
    f.pq_ref.pqkg_sha256 = f.pqkg.digest().unwrap();
    f.assert_rejected("PQ_KEY_UNBOUND", 3);
}

#[test]
fn optional_hybrid_still_requires_every_declared_signature() {
    let mut f = fixture();
    f.pqsg.entries.clear();
    f.pq_ref.pqsg_sha256 = f.pqsg.digest().unwrap();
    f.assert_rejected("PQ_KEY_MISSING", 2);
    f.pq_ref.grant_key_ids[0] = None;
    f.pq_ref.edition_key_id = None;
    f.pq_ref.edition_sig_sha256 = None;
    assert!(f.check(PqPolicy::OptionalHybrid).is_empty());
    let required = f.check(PqPolicy::RequiredHybrid);
    assert_eq!(required.len(), 2);
    assert!(
        required
            .iter()
            .all(|r| r.status == Status::Fail && r.reason.as_str() == "PQ_KEY_MISSING")
    );
}

#[test]
fn out_of_range_indices_and_invalid_editions_never_pass() {
    let mut f = fixture();
    for sig in &mut f.pqsg.entries {
        sig.pq_key_index = 1;
    }
    f.pq_ref.pqsg_sha256 = f.pqsg.digest().unwrap();
    f.assert_rejected("PQ_KEY_MISSING", 2);
    for sig in &mut f.pqsg.entries {
        sig.pq_key_index = 0;
    }
    f.pqsg.entries[1].context_id = CTX_ID_STANDING_GRANT;
    f.pq_ref.pqsg_sha256 = f.pqsg.digest().unwrap();
    f.assert_rejected("PQ_MISMATCH", 1);
    f.pqsg.entries[1].context_id = CTX_ID_EDITION;
    f.pqsg.entries[1].sig[0] ^= 1;
    f.pq_ref.edition_sig_sha256 = Some(f.pqsg.entries[1].sig_sha256());
    f.pq_ref.pqsg_sha256 = f.pqsg.digest().unwrap();
    f.assert_rejected("PQ_MISMATCH", 1);
    assert_eq!(f.check(PqPolicy::RequiredHybrid)[0].status, Status::Pass);
}

#[test]
fn embedded_review_reports_declared_keys_without_claiming_hybrid_verification() {
    use stemproof_package::{evidence::Evidence, manifest::Manifest, riff};
    let wav = std::fs::read("../../fixtures/masters/a.wav").unwrap();
    let (pcm, raw) = riff::read(&wav).unwrap();
    let evidence = Evidence::parse(raw.unwrap()).unwrap();
    let mut manifest = Manifest::decode(evidence.manifest).unwrap();
    let mut pointer = fixture().pq_ref;
    let id = hex::encode(pointer.grant_key_ids[0].unwrap().0);
    pointer
        .grant_key_ids
        .resize(manifest.purchase.items.len(), None);
    manifest.pq = Some(pointer);
    let evidence = Evidence {
        manifest: &manifest.encode().unwrap(),
        ..evidence
    }
    .encode()
    .unwrap();
    let embedded = riff::write(pcm, Some(&evidence)).unwrap();
    let report = stemproof_verification::review::review(&embedded, None, &[], &[], &[]);
    assert_eq!(report.context.pq_algorithm.as_deref(), Some("ML-DSA-44"));
    assert_eq!(report.context.pq_key_ids, Some(vec![id]));
    assert!(
        !report
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "PQ_MATCH")
    );
}

#[test]
fn embedded_review_verifies_both_signatures_and_detects_changed_evidence() {
    use stemproof_package::{
        digest, evidence::Evidence, manifest::Manifest, pq_tables::encode_section, riff,
    };
    let wav = std::fs::read("../../fixtures/masters/a.wav").unwrap();
    let (pcm, raw) = riff::read(&wav).unwrap();
    let evidence = Evidence::parse(raw.unwrap()).unwrap();
    let mut m = Manifest::decode(evidence.manifest).unwrap();
    // Sign the test grant and edition independently of the historical settlement.
    let signer = EdSigningKey::from_bytes(&[12; 32]);
    let owner = Fixed(signer.verifying_key().to_bytes());
    m.purchase.items[0].musician = owner;
    m.edition.editor = owner;
    let grant = digest::standing_grant(&m.purchase, &m.purchase.items[0]);
    m.purchase.items[0].grant_signature = Fixed(signer.sign(&grant.0).to_bytes());
    let edition = m.edition.digest(&m.purchase);
    m.edition.signature = Fixed(signer.sign(&edition.0).to_bytes());
    let mut f = signed_fixture(
        m.purchase.network_id.0,
        m.purchase.checkout.0,
        grant.0,
        edition.0,
    );
    f.pq_ref.grant_key_ids.resize(3, None);
    m.pq = Some(f.pq_ref);
    let mut bytes = Evidence {
        manifest: &m.encode().unwrap(),
        ..evidence
    }
    .encode()
    .unwrap();
    bytes.extend(encode_section(b"PQKG", &f.pqkg.encode().unwrap()).unwrap());
    bytes.extend(encode_section(b"PQSG", &f.pqsg.encode().unwrap()).unwrap());
    let review = |bytes: &[u8]| {
        let master = riff::write(pcm, Some(bytes)).unwrap();
        stemproof_verification::review::review(&master, None, &[], &[], &[]).findings
    };
    assert_eq!(
        review(&bytes)
            .iter()
            .filter(|r| r.reason.as_str() == "PQ_MATCH")
            .count(),
        2
    );
    *bytes.last_mut().unwrap() ^= 1;
    assert!(
        review(&bytes)
            .iter()
            .any(|r| r.reason.as_str() == "PQ_MISMATCH" && r.status == Status::Fail)
    );
}

#[test]
fn hybrid_rejects_duplicate_slots_and_inconsistent_key_pointers() {
    let mut f = fixture();
    f.pqsg.entries.push(f.pqsg.entries[0].clone());
    f.pq_ref.pqsg_sha256 = f.pqsg.digest().unwrap();
    f.assert_rejected("PQ_MISMATCH", 1);
    f.pqsg.entries.pop();
    f.pq_ref.pqsg_sha256 = f.pqsg.digest().unwrap();
    f.pq_ref.grant_key_ids[0] = Some(Fixed([1; 32]));
    f.assert_rejected("PQ_MISMATCH", 1);
    f.pq_ref.edition_key_id = Some(Fixed([2; 32]));
    f.assert_rejected("PQ_MISMATCH", 2);
}

#[test]
fn multitrack_v4_inline_pq_and_edition_hybrid_fail_closed() {
    use stemproof_audio::arrangement::{Arrangement, Clip, Track, UNITY};
    use stemproof_package::{
        digest,
        grant::{Item, LicenseOrder, Terms},
        multitrack::{Edition, EditionEvidence, Manifest, Sidecar},
        riff,
    };

    let wav_bytes = std::fs::read("../../fixtures/audio/drums.wav").unwrap();
    let pcm_mono = stemproof_package::wav::source(&wav_bytes).unwrap().bytes();
    let frames = (pcm_mono.len() / 2) as u32;
    let source = stemproof_audio::arrangement::Source::new(pcm_mono, 1).unwrap();
    let mut packed = vec![1u8, 1u8];
    packed.extend_from_slice(&(pcm_mono.len() as u32).to_le_bytes());
    packed.extend_from_slice(pcm_mono);
    let recipe = Arrangement {
        kind: 0,
        frames,
        sources: 1,
        tracks: vec![Track {
            gain: UNITY,
            pan: 0,
            mute: false,
        }],
        clips: vec![Clip {
            source: 0,
            track: 0,
            start: 0,
            from: 0,
            to: frames,
            fade_in: 0,
            fade_out: 0,
        }],
    };
    let recipe_bytes = recipe.encode().unwrap();
    let mut rendered = Vec::with_capacity(frames as usize * 4);
    recipe
        .stream(&[source], |pair| {
            rendered.extend_from_slice(&pair[0].to_le_bytes());
            rendered.extend_from_slice(&pair[1].to_le_bytes());
            Ok(())
        })
        .unwrap();
    let master_wav = riff::write(&rendered, None).unwrap();
    let master_digest = Fixed(stemproof_audio::pcm::stereo(&rendered).unwrap().digest());

    let signer = EdSigningKey::from_bytes(&[7u8; 32]);
    let owner = Fixed(signer.verifying_key().to_bytes());
    let editor_sk = EdSigningKey::from_bytes(&[19u8; 32]);
    let editor = Fixed(editor_sk.verifying_key().to_bytes());
    let pq_sk = MlSigningKey::<MlDsa44>::from_seed(&[41u8; 32].into());
    let pq_pub: [u8; limits::PQ_KEY_BYTES] = pq_sk.verifying_key().encode().into();
    let pq_key_id = PqKeyEntry::compute_key_id(&pq_pub);
    let editor_pq_sk = MlSigningKey::<MlDsa44>::from_seed(&[53u8; 32].into());
    let editor_pq_pub: [u8; limits::PQ_KEY_BYTES] = editor_pq_sk.verifying_key().encode().into();
    let editor_pq_key_id = PqKeyEntry::compute_key_id(&editor_pq_pub);

    let net = [3u8; 32];
    let checkout = [4u8; 32];
    let native_sac = [5u8; 32];
    let agreement = "Licensed for campaign test.";
    let agreement_digest = digest::agreement(agreement);
    let terms = Terms {
        salt: Fixed([10u8; 32]),
        campaign_id: Fixed([11u8; 32]),
        recipient_id: Fixed([12u8; 32]),
        editor,
        use_code: 1,
        valid_from: stemproof_package::scalars::Decimal(100),
        valid_until: stemproof_package::scalars::Decimal(200),
        flags: 127,
        initial_recipe: None,
        agreement: agreement.into(),
    };
    let terms_digest = digest::terms_for(&terms, true);

    let mut purchase = LicenseOrder {
        network_id: Fixed(net),
        checkout: stemproof_package::scalars::Address(checkout),
        native_sac: stemproof_package::scalars::Address(native_sac),
        asset: Some(stemproof_package::scalars::Address(native_sac)),
        inline_pq_keys: vec![Fixed(pq_pub)],
        payer: stemproof_package::scalars::Address(editor.0),
        order_id: Fixed([21u8; 32]),
        items: vec![Item {
            slot: 0,
            musician: owner,
            payee: stemproof_package::scalars::Payee(owner.0, None),
            payee_mux_id: None,
            pq_key_id: Some(Fixed(pq_key_id)),
            inline_pq_index: Some(0),
            wallet_pq_binding_sig: None,
            pq_sig: None,
            source: Fixed(source.digest),
            min_price: stemproof_package::scalars::Decimal(10),
            allowed_flags: 127,
            use_code: 1,
            valid_from: stemproof_package::scalars::Decimal(100),
            valid_until: stemproof_package::scalars::Decimal(200),
            agreement_digest,
            grant_signature: Fixed([0u8; 64]),
            price: stemproof_package::scalars::Decimal(10),
            granted_flags: 127,
            terms: terms_digest,
        }],
    };
    let grant = stemproof_package::grant::RecordingGrant::new(&purchase, &purchase.items[0]);
    let grant_digest = grant.digest();
    let bind_msg = wallet_pq_bind_message(&net, &checkout, &owner.0, &pq_key_id);
    purchase.items[0].wallet_pq_binding_sig = Some(Fixed(signer.sign(&bind_msg.0).to_bytes()));
    let grant_pq_sig: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&grant_digest.0, CTX_STANDING_GRANT)
        .unwrap()
        .encode()
        .into();
    purchase.items[0].pq_sig = Some(Box::new(Fixed(grant_pq_sig)));
    purchase.items[0].grant_signature = Fixed(
        signer
            .sign(&stemproof_package::signatures::wallet_message(grant_digest, "publish stem").0)
            .to_bytes(),
    );

    let mut manifest = Manifest {
        schema: "stemproof/manifest/4".into(),
        purchase,
        private_terms: vec![terms],
        edition: Edition {
            hybrid: None,
            transaction_hash: Fixed([31u8; 32]),
            editor,
            recipe: hex::encode(recipe_bytes),
            master_digest,
            signature: Fixed([0u8; 64]),
        },
        pq: None,
    };
    let edition_digest = manifest.edition_digest().unwrap();
    let ed_bind_msg = wallet_pq_bind_message(&net, &checkout, &editor.0, &editor_pq_key_id);
    let ed_bind_sig = Fixed(editor_sk.sign(&ed_bind_msg.0).to_bytes());
    let ed_pq_sig: [u8; limits::PQ_SIG_BYTES] = editor_pq_sk
        .expanded_key()
        .sign_deterministic(&edition_digest.0, CTX_EDITION)
        .unwrap()
        .encode()
        .into();
    manifest.edition.hybrid = Some(Box::new(EditionEvidence {
        public_key: Fixed(editor_pq_pub),
        wallet_pq_binding_sig: ed_bind_sig,
        pq_sig: Fixed(ed_pq_sig),
    }));
    manifest.edition.signature = Fixed(editor_sk.sign(&edition_digest.0).to_bytes());

    let review_manifest = |m: &Manifest| {
        let m_bytes = serde_json::to_vec(m).unwrap();
        let stpf = Sidecar::encode(&m_bytes, &packed, b"{}").unwrap_or_else(|_| {
            [
                b"STPF\x02".as_slice(),
                &(m_bytes.len() as u32).to_le_bytes(),
                &m_bytes,
                &packed,
                &2u32.to_le_bytes(),
                b"{}",
            ]
            .concat()
        });
        stemproof_verification::multitrack::review(&master_wav, &stpf, &[], &[], &[])
    };

    let valid = review_manifest(&manifest);
    assert_eq!(
        valid
            .findings
            .iter()
            .filter(|f| f.status == Status::Pass && f.reason.as_str() == "PQ_MATCH")
            .count(),
        2,
        "unexpected findings: {:?}",
        valid
            .findings
            .iter()
            .map(|f| (f.status, f.reason.as_str()))
            .collect::<Vec<_>>()
    );
    assert!(
        !valid
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "BAD_EDITION_SIGNATURE")
    );

    // Tamper edition.hybrid pq_sig -> fail closed with BAD_EDITION_SIGNATURE.
    manifest.edition.hybrid.as_mut().unwrap().pq_sig.0[0] ^= 1;
    let tampered_sig = review_manifest(&manifest);
    assert!(
        tampered_sig
            .findings
            .iter()
            .any(|f| f.status == Status::Fail && f.reason.as_str() == "BAD_EDITION_SIGNATURE")
    );

    // Tamper wallet binding sig -> fail closed with BAD_EDITION_SIGNATURE.
    manifest.edition.hybrid.as_mut().unwrap().pq_sig.0[0] ^= 1;
    manifest
        .edition
        .hybrid
        .as_mut()
        .unwrap()
        .wallet_pq_binding_sig
        .0[0] ^= 1;
    let tampered_bind = review_manifest(&manifest);
    assert!(
        tampered_bind
            .findings
            .iter()
            .any(|f| f.status == Status::Fail && f.reason.as_str() == "BAD_EDITION_SIGNATURE")
    );

    // Restore edition.hybrid, then verify both complete and omitted cases under pqPolicy: required_hybrid.
    manifest
        .edition
        .hybrid
        .as_mut()
        .unwrap()
        .wallet_pq_binding_sig
        .0[0] ^= 1;
    let base_policy =
        std::fs::read_to_string("../../fixtures/receipts/arrangement/policy.json").unwrap();
    let required_policy = base_policy.replacen("{", "{\"pqPolicy\":\"required_hybrid\",", 1);
    let validators = std::fs::read("../../fixtures/trust/validators.toml").unwrap();
    let review_required = |m: &Manifest| {
        let m_bytes = serde_json::to_vec(m).unwrap();
        let stpf = Sidecar::encode(&m_bytes, &packed, b"{}").unwrap();
        stemproof_verification::multitrack::review(
            &master_wav,
            &stpf,
            &[],
            required_policy.as_bytes(),
            &validators,
        )
    };
    let complete_required = review_required(&manifest);
    assert_eq!(
        complete_required
            .findings
            .iter()
            .filter(|f| f.status == Status::Pass && f.reason.as_str() == "PQ_MATCH")
            .count(),
        2
    );
    assert!(
        !complete_required
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "PQ_MISSING" || f.reason.as_str() == "PQ_MISMATCH")
    );

    let ed_hybrid = manifest.edition.hybrid.take();
    let omitted_required = review_required(&manifest);
    assert!(
        omitted_required
            .findings
            .iter()
            .any(|f| f.status == Status::Fail && f.reason.as_str() == "PQ_KEY_MISSING"),
        "unexpected findings: {:?}",
        omitted_required
            .findings
            .iter()
            .map(|f| (f.status, f.reason.as_str()))
            .collect::<Vec<_>>()
    );
    manifest.edition.hybrid = ed_hybrid;
}
