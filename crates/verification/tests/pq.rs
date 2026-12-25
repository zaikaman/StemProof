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
    let net = [7u8; 32];
    let contract = [8u8; 32];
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

    let grant_digest = [0x42u8; 32];
    let edition_digest = [0x24u8; 32];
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
