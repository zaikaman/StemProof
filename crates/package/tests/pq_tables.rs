use ed25519_dalek::{Signer, SigningKey as EdSigningKey};
use ml_dsa::{Keypair, MlDsa44, SigningKey as MlSigningKey};
use sha2::{Digest, Sha256};
use stemproof_package::{
    limits,
    pq_tables::{
        ALG_ML_DSA_44, CTX_EDITION, CTX_ID_EDITION, CTX_ID_STANDING_GRANT, CTX_PQ_KEY_POP,
        CTX_STANDING_GRANT, PqKeyEntry, PqKeyTable, PqManifestRef, PqSigEntry, PqSigTable,
        SIG_KIND_EDITION, SIG_KIND_GRANT, TAG_PQKG, TAG_PQSG, decode_sections, encode_section,
    },
    scalars::Fixed,
    signatures::{pq_pop_message, verify_ml_dsa_44, wallet_pq_bind_message},
};

fn build_entry(
    seed: u8,
    net: &[u8; 32],
    contract: &[u8; 32],
) -> (EdSigningKey, MlSigningKey<MlDsa44>, PqKeyEntry) {
    let ed_sk = EdSigningKey::from_bytes(&[seed; 32]);
    let owner: [u8; 32] = ed_sk.verifying_key().to_bytes();
    let pq_sk = MlSigningKey::<MlDsa44>::from_seed(&[seed.wrapping_add(100); 32].into());
    let pubkey: [u8; limits::PQ_KEY_BYTES] = pq_sk.verifying_key().encode().into();
    let pq_key_id = PqKeyEntry::compute_key_id(&pubkey);
    let bind_msg = wallet_pq_bind_message(net, contract, &owner, &pq_key_id);
    let wallet_binding_sig = ed_sk.sign(&bind_msg.0).to_bytes();
    let pop_msg = pq_pop_message(net, contract, &owner, &pq_key_id);
    let pop_sig: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&pop_msg.0, CTX_PQ_KEY_POP)
        .unwrap()
        .encode()
        .into();
    (
        ed_sk,
        pq_sk,
        PqKeyEntry {
            pq_key_id,
            owner,
            alg_id: ALG_ML_DSA_44,
            pubkey,
            wallet_binding_sig,
            pop_sig,
        },
    )
}

#[test]
fn pqkg_pqsg_roundtrip_and_limits() {
    let net = [1u8; 32];
    let contract = [2u8; 32];
    let (_, pq_sk, entry) = build_entry(10, &net, &contract);
    let key_table = PqKeyTable {
        entries: vec![entry.clone()],
    };
    let encoded_kg = key_table.encode().unwrap();
    let decoded_kg = PqKeyTable::decode(&encoded_kg).unwrap();
    assert_eq!(decoded_kg, key_table);

    let msg = Sha256::digest(b"grant-digest");
    let sig_grant: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&msg, CTX_STANDING_GRANT)
        .unwrap()
        .encode()
        .into();
    let sig_edition: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&msg, CTX_EDITION)
        .unwrap()
        .encode()
        .into();

    assert!(verify_ml_dsa_44(&entry.pubkey, &msg, &sig_grant, CTX_STANDING_GRANT).is_ok());
    assert!(verify_ml_dsa_44(&entry.pubkey, &msg, &sig_grant, CTX_EDITION).is_err());

    let sig_table = PqSigTable {
        entries: vec![
            PqSigEntry {
                kind: SIG_KIND_GRANT,
                slot_or_edition: 0,
                pq_key_index: 0,
                context_id: CTX_ID_STANDING_GRANT,
                sig: sig_grant,
            },
            PqSigEntry {
                kind: SIG_KIND_EDITION,
                slot_or_edition: 0,
                pq_key_index: 0,
                context_id: CTX_ID_EDITION,
                sig: sig_edition,
            },
        ],
    };
    let encoded_sg = sig_table.encode().unwrap();
    let decoded_sg = PqSigTable::decode(&encoded_sg).unwrap();
    assert_eq!(decoded_sg, sig_table);

    // Tagged trailer round-trip.
    let mut trailer = encode_section(TAG_PQKG, &encoded_kg).unwrap();
    trailer.extend_from_slice(&encode_section(TAG_PQSG, &encoded_sg).unwrap());
    let (kg2, sg2) = decode_sections(&trailer).unwrap();
    assert_eq!(kg2.unwrap(), key_table);
    assert_eq!(sg2.unwrap(), sig_table);

    // Compact JSON pointer stays tiny even for 16+ keys.
    let pq_ref = PqManifestRef {
        algorithm: "ML-DSA-44".into(),
        pqkg_sha256: key_table.digest().unwrap(),
        pqsg_sha256: sig_table.digest().unwrap(),
        grant_key_ids: vec![Some(Fixed(entry.pq_key_id)); 16],
        edition_key_id: Some(Fixed(entry.pq_key_id)),
        edition_sig_sha256: Some(sig_table.entries[1].sig_sha256()),
    };
    let ref_json = serde_json::to_vec(&pq_ref).unwrap();
    assert!(ref_json.len() < 4096);
    assert!(ref_json.len() < limits::RECORD);

    // Tampered pubkey fails content-hash check.
    let mut bad_kg = encoded_kg.clone();
    bad_kg[8 + 32 + 32 + 1] ^= 0xff;
    assert_eq!(PqKeyTable::decode(&bad_kg).unwrap_err(), "PQ_KEY_MISMATCH");

    // Duplicate key rejected.
    let dup = PqKeyTable {
        entries: vec![entry.clone(), entry],
    };
    assert_eq!(dup.encode().unwrap_err(), "DUPLICATE_PQ_KEY");

    // Truncated / unknown section rejected.
    assert_eq!(
        decode_sections(&trailer[..trailer.len() - 1]).unwrap_err(),
        "TRUNCATED"
    );
    assert_eq!(
        decode_sections(b"XXXX\x00\x00\x00\x00").unwrap_err(),
        "UNKNOWN_SECTION_TAG"
    );

    // Oversized table rejected before allocation.
    let oversized = vec![0u8; limits::PQKG_MAX + 1];
    assert_eq!(PqKeyTable::decode(&oversized).unwrap_err(), "FIELD_LIMIT");
}

#[test]
fn rejects_ambiguous_and_out_of_bounds_pq_sections() {
    use stemproof_package::pq_tables::{CTX_ID_PRIVATE_GRANT, CTX_PRIVATE_GRANT};
    let (_, _, entry) = build_entry(13, &[4; 32], &[5; 32]);
    let mut kg = PqKeyTable {
        entries: vec![entry.clone()],
    }
    .encode()
    .unwrap();
    let mut sig = PqSigEntry {
        kind: SIG_KIND_GRANT,
        slot_or_edition: 0,
        pq_key_index: 0,
        context_id: CTX_ID_PRIVATE_GRANT,
        sig: [0; limits::PQ_SIG_BYTES],
    };
    assert_eq!(sig.context_bytes().unwrap(), CTX_PRIVATE_GRANT);
    let mut sg = PqSigTable {
        entries: vec![sig.clone()],
    }
    .encode()
    .unwrap();
    for (tag, table, reason) in [
        (TAG_PQKG, &kg, "DUPLICATE_PQKG"),
        (TAG_PQSG, &sg, "DUPLICATE_PQSG"),
    ] {
        let section = encode_section(tag, table).unwrap();
        assert_eq!(decode_sections(&section.repeat(2)).unwrap_err(), reason);
    }
    for index in [0, 4, 5] {
        let mut keys = kg.clone();
        let mut signatures = sg.clone();
        keys[index] ^= 1;
        signatures[index] ^= 1;
        assert_eq!(PqKeyTable::decode(&keys).unwrap_err(), "BAD_PQKG");
        assert_eq!(PqSigTable::decode(&signatures).unwrap_err(), "BAD_PQSG");
    }
    kg[4] = 2;
    kg.extend_from_within(8..);
    assert_eq!(PqKeyTable::decode(&kg).unwrap_err(), "DUPLICATE_PQ_KEY");
    kg[8 + 64] = 0xff;
    assert_eq!(PqKeyTable::decode(&kg).unwrap_err(), "UNSUPPORTED_PQ_ALG");
    sg[8] = 0xff;
    assert_eq!(PqSigTable::decode(&sg).unwrap_err(), "BAD_PQSG");
    sig.context_id = 0xff;
    assert_eq!(sig.context_bytes().unwrap_err(), "BAD_PQ_CONTEXT");
    sig.kind = 0xff;
    assert_eq!(
        PqSigTable {
            entries: vec![sig.clone()]
        }
        .encode()
        .unwrap_err(),
        "BAD_PQSG"
    );
    assert_eq!(
        PqSigTable {
            entries: vec![sig; limits::PQ_MAX_SIGS + 1]
        }
        .encode()
        .unwrap_err(),
        "FIELD_LIMIT"
    );
    assert_eq!(
        PqKeyTable {
            entries: vec![entry; limits::PQ_MAX_KEYS + 1]
        }
        .encode()
        .unwrap_err(),
        "FIELD_LIMIT"
    );
    let oversized = vec![0; limits::PQSG_MAX + 1];
    assert_eq!(PqSigTable::decode(&oversized).unwrap_err(), "FIELD_LIMIT");
    assert_eq!(
        encode_section(TAG_PQSG, &oversized).unwrap_err(),
        "FIELD_LIMIT"
    );
    assert_eq!(encode_section(b"xxxx", &[]).unwrap_err(), "BAD_SECTION_TAG");
}

#[test]
fn inline_pq_standing_grants_optional_v4_digest_and_context_bounds() {
    use stemproof_package::{
        digest,
        grant::{Item, LicenseOrder, RecordingGrant},
        pq_tables::CTX_PRIVATE_GRANT,
        scalars::{Address, Decimal, Payee},
        signatures::{verify_standing_grant, wallet_message},
    };
    let net = [1u8; 32];
    let contract = [2u8; 32];
    let (ed_sk, pq_sk, entry) = build_entry(15, &net, &contract);

    // FIPS 204 allows contexts up to 255 bytes inclusive and rejects 256 bytes.
    let msg = Sha256::digest(b"ctx-boundary");
    let ctx255 = [0x5au8; 255];
    let sig255: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&msg, &ctx255)
        .unwrap()
        .encode()
        .into();
    assert!(verify_ml_dsa_44(&entry.pubkey, &msg, &sig255, &ctx255).is_ok());
    assert_eq!(
        verify_ml_dsa_44(&entry.pubkey, &msg, &sig255, &[0x5au8; 256]),
        Err("BAD_PQ_CONTEXT")
    );

    // Independently check v4 optional field tagging (0 for None, 1 || bytes for Some).
    let asset = Address::<true>([3u8; 32]);
    let base_item = |mux: Option<u64>, pq_id: Option<[u8; 32]>, allowed_flags: u16| Item {
        slot: 0,
        musician: Fixed(entry.owner),
        source: Fixed([4u8; 32]),
        terms: Fixed([5u8; 32]),
        payee: Payee(entry.owner, mux),
        payee_mux_id: mux.map(Decimal),
        pq_key_id: pq_id.map(Fixed),
        inline_pq_index: Some(0),
        pq_sig: None,
        wallet_pq_binding_sig: Some(Fixed(entry.wallet_binding_sig)),
        price: Decimal(10),
        min_price: Decimal(10),
        allowed_flags,
        granted_flags: allowed_flags & 1023,
        use_code: 1,
        valid_from: Decimal(1),
        valid_until: Decimal(100),
        agreement_digest: Fixed([6u8; 32]),
        grant_signature: Fixed([0u8; 64]),
    };
    let expected_grant_hash = |mux: Option<u64>, pq_id: Option<[u8; 32]>, allowed_flags: u16| {
        let mut h = Sha256::new();
        h.update(b"StemProof/v4/standing_grant\0");
        h.update(net);
        h.update(contract);
        h.update(asset.0);
        h.update(entry.owner);
        h.update(entry.owner);
        match mux {
            Some(m) => {
                h.update([1u8]);
                h.update(m.to_be_bytes());
            }
            None => h.update([0u8]),
        }
        h.update([4u8; 32]);
        h.update(10u64.to_be_bytes());
        h.update(allowed_flags.to_be_bytes());
        h.update([1u8]);
        h.update(1u64.to_be_bytes());
        h.update(100u64.to_be_bytes());
        h.update([6u8; 32]);
        match pq_id {
            Some(id) => {
                h.update([1u8]);
                h.update(id);
            }
            None => h.update([0u8]),
        }
        Fixed::<32>(h.finalize().into())
    };
    let make_order = |item: Item| LicenseOrder {
        network_id: Fixed(net),
        checkout: Address(contract),
        native_sac: Address([9u8; 32]),
        payer: Address([8u8; 32]),
        asset: Some(asset),
        inline_pq_keys: vec![Fixed(entry.pubkey)],
        order_id: Fixed([7u8; 32]),
        items: vec![item],
    };

    let none_order = make_order(base_item(None, None, 127));
    assert_eq!(
        digest::standing_grant(&none_order, &none_order.items[0]),
        expected_grant_hash(None, None, 127)
    );
    let some_order = make_order(base_item(Some(42), Some(entry.pq_key_id), 127));
    assert_eq!(
        digest::standing_grant(&some_order, &some_order.items[0]),
        expected_grant_hash(Some(42), Some(entry.pq_key_id), 127)
    );

    // Public inline PQ standing grant verifies cleanly.
    let mut pub_item = base_item(None, Some(entry.pq_key_id), 127);
    let pub_order_unsigned = make_order(pub_item.clone());
    let pub_digest = digest::standing_grant(&pub_order_unsigned, &pub_order_unsigned.items[0]);
    pub_item.grant_signature = Fixed(
        ed_sk
            .sign(&wallet_message(pub_digest, "publish stem").0)
            .to_bytes(),
    );
    let pub_pq_sig: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&pub_digest.0, CTX_STANDING_GRANT)
        .unwrap()
        .encode()
        .into();
    pub_item.pq_sig = Some(Box::new(Fixed(pub_pq_sig)));
    let pub_order = make_order(pub_item.clone());
    assert!(verify_standing_grant(&pub_order, &pub_order.items[0]).is_ok());

    // Private inline PQ standing grant (flag 1024) verifies with private_grant digest and context.
    let mut priv_item = base_item(None, Some(entry.pq_key_id), 1024 | 127);
    let priv_order_unsigned = make_order(priv_item.clone());
    let priv_digest = digest::private_grant(&priv_order_unsigned, &priv_order_unsigned.items[0]);
    priv_item.grant_signature = Fixed(
        ed_sk
            .sign(&wallet_message(priv_digest, "sign permission").0)
            .to_bytes(),
    );
    let priv_pq_sig: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&priv_digest.0, CTX_PRIVATE_GRANT)
        .unwrap()
        .encode()
        .into();
    priv_item.pq_sig = Some(Box::new(Fixed(priv_pq_sig)));
    let priv_order = make_order(priv_item);
    assert!(verify_standing_grant(&priv_order, &priv_order.items[0]).is_ok());

    // verify_inline rejects missing asset even when pq_sig matches the v3 digest (kills `|| -> &&`).
    let mut no_asset_grant = RecordingGrant::new(&pub_order, &pub_order.items[0]);
    no_asset_grant.asset = None;
    let v3_pq_sig: [u8; limits::PQ_SIG_BYTES] = pq_sk
        .expanded_key()
        .sign_deterministic(&no_asset_grant.digest().0, CTX_STANDING_GRANT)
        .unwrap()
        .encode()
        .into();
    assert!(
        no_asset_grant
            .verify_inline(
                &Fixed(entry.pubkey),
                Fixed(entry.wallet_binding_sig),
                &Fixed(v3_pq_sig),
                None,
            )
            .is_err()
    );
    let mut wrong_kid_grant = RecordingGrant::new(&pub_order, &pub_order.items[0]);
    wrong_kid_grant.pq_key_id = Some(Fixed([0u8; 32]));
    assert!(
        wrong_kid_grant
            .verify_inline(
                &Fixed(entry.pubkey),
                Fixed(entry.wallet_binding_sig),
                &Fixed(pub_pq_sig),
                None,
            )
            .is_err()
    );
}
