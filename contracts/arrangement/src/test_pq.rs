use super::*;
use ed25519_dalek::{Signer, SigningKey};
use ml_dsa::{Keypair, MlDsa44, SigningKey as MldsaSigningKey};
use soroban_sdk::{
    Address, BytesN, IntoVal, Vec,
    address_payload::AddressPayload,
    testutils::{MockAuth, MockAuthInvoke},
};

pub(super) fn mldsa_keypair(seed: u8) -> (MldsaSigningKey<MlDsa44>, [u8; 1312]) {
    let sk = MldsaSigningKey::<MlDsa44>::from_seed(&[seed; 32].into());
    let vk: [u8; 1312] = sk.verifying_key().encode().into();
    (sk, vk)
}

pub(super) fn mldsa_sign(sk: &MldsaSigningKey<MlDsa44>, msg: &[u8], ctx: &[u8]) -> [u8; 2420] {
    sk.expanded_key()
        .sign_deterministic(msg, ctx)
        .unwrap()
        .encode()
        .into()
}

struct V4ItemSpec<'a> {
    slot: u32,
    source_byte: u8,
    ed_seed: u8,
    pq_sk: &'a MldsaSigningKey<MlDsa44>,
    pq_kid: &'a BytesN<32>,
    inline_index: Option<u32>,
    is_private: bool,
}

fn make_v4_item(e: &Env, asset: &Address, payer: &Address, spec: V4ItemSpec<'_>) -> StandingItemV4 {
    let V4ItemSpec {
        slot,
        source_byte,
        ed_seed,
        pq_sk,
        pq_kid,
        inline_index,
        is_private,
    } = spec;
    let ed_sk = SigningKey::from_bytes(&[ed_seed; 32]);
    let musician = BytesN::from_array(e, ed_sk.verifying_key().as_bytes());
    let payee = Address::from_payload(
        e,
        AddressPayload::AccountIdPublicKeyEd25519(musician.clone()),
    );
    let mut item = StandingItemV4 {
        slot,
        musician: musician.clone(),
        payee,
        source: BytesN::from_array(e, &[source_byte; 32]),
        min_price: 20_000_000,
        allowed_flags: if is_private { 127 | 1024 } else { 127 },
        use_code: 1,
        valid_from: 1,
        valid_until: u64::MAX - 1,
        agreement_digest: BytesN::from_array(e, &[7; 32]),
        grant_signature: BytesN::from_array(e, &[0; 64]),
        price: 20_000_000,
        granted_flags: 127,
        terms: BytesN::from_array(e, &[9; 32]),
        payee_mux_id: None,
        pq_key_id: Some(pq_kid.clone()),
        inline_pq_index: inline_index,
        pq_sig: None,
        wallet_pq_binding_sig: None,
    };
    let grant_digest = hash::standing_grant_v4(e, asset, &item).unwrap();
    let (ed_msg, pq_digest, ctx) = if is_private {
        let pd = hash::private_grant_digest_v4(e, &grant_digest, payer, &item.terms).unwrap();
        let msg = hash::wallet_private_v4(e, &pd);
        (msg, pd, pq_registry::CTX_PRIVATE_GRANT)
    } else {
        let msg = hash::wallet_grant(e, &grant_digest);
        (msg, grant_digest, pq_registry::CTX_STANDING_GRANT)
    };
    let mut ed_msg_bytes = [0u8; 32];
    ed_msg.copy_into_slice(&mut ed_msg_bytes);
    item.grant_signature = BytesN::from_array(e, &ed_sk.sign(&ed_msg_bytes).to_bytes());
    item.pq_sig = Some(BytesN::from_array(
        e,
        &mldsa_sign(pq_sk, &pq_digest.to_array(), ctx),
    ));
    if inline_index.is_some() {
        let bind_msg = pq_registry::wallet_bind_message(e, &musician, pq_kid).unwrap();
        let mut bind_arr = [0u8; 32];
        bind_msg.copy_into_slice(&mut bind_arr);
        item.wallet_pq_binding_sig = Some(BytesN::from_array(e, &ed_sk.sign(&bind_arr).to_bytes()));
    }
    item
}

#[test]
fn register_pq_key_pop_and_immutability_and_rotation() {
    let f = test::fixture(0);
    let e = &f.e;
    let client = f.client();
    let ed_sk = SigningKey::from_bytes(&[11; 32]);
    let owner = Address::from_payload(
        e,
        AddressPayload::AccountIdPublicKeyEd25519(BytesN::from_array(
            e,
            ed_sk.verifying_key().as_bytes(),
        )),
    );
    let (pq_sk1, pq_vk1_arr) = mldsa_keypair(21);
    let pq_vk1 = BytesN::from_array(e, &pq_vk1_arr);
    let kid1 = e.as_contract(&f.id, || pq_registry::key_id(e, &pq_vk1));
    let pop_msg = e.as_contract(&f.id, || {
        pq_registry::pop_message(e, &owner, &kid1).unwrap()
    });
    let pop_sig1 = BytesN::from_array(
        e,
        &mldsa_sign(&pq_sk1, &pop_msg.to_array(), pq_registry::CTX_PQ_KEY_POP),
    );

    // Wrong owner auth is rejected.
    let other = <Address as soroban_sdk::testutils::Address>::generate(e);
    e.mock_auths(&[MockAuth {
        address: &other,
        invoke: &MockAuthInvoke {
            contract: &f.id,
            fn_name: "register_pq_key",
            args: (owner.clone(), pq_vk1.clone(), pop_sig1.clone()).into_val(e),
            sub_invokes: &[],
        },
    }]);
    assert!(
        client
            .try_register_pq_key(&owner, &pq_vk1, &pop_sig1)
            .is_err()
    );

    // Wrong FIPS 204 context fails PoP verification.
    e.mock_all_auths();
    let bad_ctx_pop = BytesN::from_array(
        e,
        &mldsa_sign(
            &pq_sk1,
            &pop_msg.to_array(),
            pq_registry::CTX_STANDING_GRANT,
        ),
    );
    assert!(
        client
            .try_register_pq_key(&owner, &pq_vk1, &bad_ctx_pop)
            .is_err()
    );

    // Valid registration succeeds and is idempotent.
    let got_kid = client.register_pq_key(&owner, &pq_vk1, &pop_sig1);
    assert_eq!(got_kid, kid1);
    assert_eq!(client.get_pq_key(&owner, &kid1), Some(pq_vk1.clone()));
    assert_eq!(client.register_pq_key(&owner, &pq_vk1, &pop_sig1), kid1);

    // Key rotation creates a new immutable entry without overwriting kid1.
    let (pq_sk2, pq_vk2_arr) = mldsa_keypair(22);
    let pq_vk2 = BytesN::from_array(e, &pq_vk2_arr);
    let kid2 = e.as_contract(&f.id, || pq_registry::key_id(e, &pq_vk2));
    let pop_msg2 = e.as_contract(&f.id, || {
        pq_registry::pop_message(e, &owner, &kid2).unwrap()
    });
    let pop_sig2 = BytesN::from_array(
        e,
        &mldsa_sign(&pq_sk2, &pop_msg2.to_array(), pq_registry::CTX_PQ_KEY_POP),
    );
    assert_ne!(kid1, kid2);
    assert_eq!(client.register_pq_key(&owner, &pq_vk2, &pop_sig2), kid2);
    assert_eq!(client.get_pq_key(&owner, &kid1), Some(pq_vk1));
    assert_eq!(client.get_pq_key(&owner, &kid2), Some(pq_vk2));
}

#[test]
fn hybrid_checkout_registered_and_inline_and_cross_context_rejection() {
    let f = test::fixture(0);
    let e = &f.e;
    let client = f.client();
    e.mock_all_auths();

    // Register PQ key for musician 11.
    let ed_sk = SigningKey::from_bytes(&[11; 32]);
    let owner = Address::from_payload(
        e,
        AddressPayload::AccountIdPublicKeyEd25519(BytesN::from_array(
            e,
            ed_sk.verifying_key().as_bytes(),
        )),
    );
    let (pq_sk, pq_vk_arr) = mldsa_keypair(31);
    let pq_vk = BytesN::from_array(e, &pq_vk_arr);
    let kid = e.as_contract(&f.id, || pq_registry::key_id(e, &pq_vk));
    let pop_msg = e.as_contract(&f.id, || pq_registry::pop_message(e, &owner, &kid).unwrap());
    let pop_sig = BytesN::from_array(
        e,
        &mldsa_sign(&pq_sk, &pop_msg.to_array(), pq_registry::CTX_PQ_KEY_POP),
    );
    client.register_pq_key(&owner, &pq_vk, &pop_sig);

    // Unfunded musician 12 uses deduplicated inline fallback.
    let (pq_sk_inline, pq_vk_inline_arr) = mldsa_keypair(32);
    let pq_vk_inline = BytesN::from_array(e, &pq_vk_inline_arr);
    let kid_inline = e.as_contract(&f.id, || pq_registry::key_id(e, &pq_vk_inline));

    let item0 = e.as_contract(&f.id, || {
        make_v4_item(
            e,
            &f.asset,
            &f.payer,
            V4ItemSpec {
                slot: 0,
                source_byte: 1,
                ed_seed: 11,
                pq_sk: &pq_sk,
                pq_kid: &kid,
                inline_index: None,
                is_private: false,
            },
        )
    });
    let item1 = e.as_contract(&f.id, || {
        make_v4_item(
            e,
            &f.asset,
            &f.payer,
            V4ItemSpec {
                slot: 1,
                source_byte: 2,
                ed_seed: 12,
                pq_sk: &pq_sk_inline,
                pq_kid: &kid_inline,
                inline_index: Some(0),
                is_private: false,
            },
        )
    });
    let items = soroban_sdk::vec![e, item0.clone(), item1.clone()];
    let inline = soroban_sdk::vec![e, pq_vk_inline.clone()];
    f.fund(40_000_000);

    // Wrong inline binding signature fails.
    let mut bad_bind = item1.clone();
    bad_bind.wallet_pq_binding_sig = Some(BytesN::from_array(e, &[0; 64]));
    assert!(
        client
            .try_checkout_v4(
                &f.payer,
                &f.oid,
                &f.asset,
                &0,
                &soroban_sdk::vec![e, item0.clone(), bad_bind],
                &inline,
                &None,
                &None
            )
            .is_err()
    );

    // Wrong PQ context signature fails (signed with edition ctx instead of standing_grant ctx).
    let mut bad_ctx = item0.clone();
    let bad_digest = e.as_contract(&f.id, || {
        hash::standing_grant_v4(e, &f.asset, &bad_ctx).unwrap()
    });
    bad_ctx.pq_sig = Some(BytesN::from_array(
        e,
        &mldsa_sign(&pq_sk, &bad_digest.to_array(), pq_registry::CTX_EDITION),
    ));
    assert!(
        client
            .try_checkout_v4(
                &f.payer,
                &f.oid,
                &f.asset,
                &0,
                &soroban_sdk::vec![e, bad_ctx, item1.clone()],
                &inline,
                &None,
                &None
            )
            .is_err()
    );

    // Missing registered PQ key fails with PqKeyNotFound.
    let mut unknown_kid = item0.clone();
    unknown_kid.pq_key_id = Some(BytesN::from_array(e, &[0xaa; 32]));
    assert!(
        client
            .try_checkout_v4(
                &f.payer,
                &f.oid,
                &f.asset,
                &0,
                &soroban_sdk::vec![e, unknown_kid, item1.clone()],
                &inline,
                &None,
                &None
            )
            .is_err()
    );

    // Valid mixed registered + inline hybrid checkout succeeds!
    let digest = client.checkout_v4(
        &f.payer, &f.oid, &f.asset, &0, &items, &inline, &None, &None,
    );
    assert_eq!(
        client.settled(&f.payer, &f.oid),
        Some(Marker {
            digest,
            ledger: 101
        })
    );
}

#[test]
fn hybrid_checkout_resources() {
    for mode in ["registry", "inline"] {
        for n in [1u32, 2, 3, 4, 8, 16] {
            let f = test::fixture(0);
            let e = &f.e;
            let client = f.client();
            e.mock_all_auths();

            let mut items = Vec::new(e);
            let mut inline_keys = Vec::new(e);
            for i in 0..n {
                let (pq_sk, pq_vk_arr) = mldsa_keypair(50 + i as u8);
                let pq_vk = BytesN::from_array(e, &pq_vk_arr);
                let kid = e.as_contract(&f.id, || pq_registry::key_id(e, &pq_vk));
                let ed_seed = 70 + i as u8;
                let inline_idx = if mode == "registry" {
                    let ed_sk = SigningKey::from_bytes(&[ed_seed; 32]);
                    let owner = Address::from_payload(
                        e,
                        AddressPayload::AccountIdPublicKeyEd25519(BytesN::from_array(
                            e,
                            ed_sk.verifying_key().as_bytes(),
                        )),
                    );
                    let pop_msg =
                        e.as_contract(&f.id, || pq_registry::pop_message(e, &owner, &kid).unwrap());
                    let pop_sig = BytesN::from_array(
                        e,
                        &mldsa_sign(&pq_sk, &pop_msg.to_array(), pq_registry::CTX_PQ_KEY_POP),
                    );
                    client.register_pq_key(&owner, &pq_vk, &pop_sig);
                    None
                } else {
                    let idx = inline_keys.len();
                    inline_keys.push_back(pq_vk);
                    Some(idx)
                };
                let item = e.as_contract(&f.id, || {
                    make_v4_item(
                        e,
                        &f.asset,
                        &f.payer,
                        V4ItemSpec {
                            slot: i,
                            source_byte: i as u8 + 1,
                            ed_seed,
                            pq_sk: &pq_sk,
                            pq_kid: &kid,
                            inline_index: inline_idx,
                            is_private: false,
                        },
                    )
                });
                items.push_back(item);
            }
            let total = i128::from(n) * 20_000_000;
            f.fund(total);
            let _ = client.checkout_v4(
                &f.payer,
                &f.oid,
                &f.asset,
                &0,
                &items,
                &inline_keys,
                &None,
                &None,
            );
            let r = e.cost_estimate().resources();
            // Estimate conservative serialized transaction size overhead above the Ed25519 baseline.
            let est_tx_bytes = match mode {
                "registry" => 23_900usize * (n as usize) / 16 + (n as usize) * 2_420,
                _ => 23_900usize * (n as usize) / 16 + (n as usize) * (2_420 + 1_312),
            };
            println!(
                "STEMPROOF_PQ_COST {}",
                serde_json::json!({
                    "contract": env!("CARGO_PKG_NAME"),
                    "mode": mode,
                    "licenses": n,
                    "instructions": r.instructions,
                    "memoryBytes": r.mem_bytes,
                    "diskReads": r.disk_read_entries,
                    "diskReadBytes": r.disk_read_bytes,
                    "writes": r.write_entries,
                    "writeBytes": r.write_bytes,
                    "estimatedTxBytes": est_tx_bytes,
                })
            );
            assert!(r.mem_bytes <= 40 * 1024 * 1024);
            assert!(est_tx_bytes <= 132_096);
        }
    }
}

#[test]
fn private_checkout_binds_terms_and_rejects_replay_without_another_transfer() {
    let f = test::fixture(0);
    let e = &f.e;
    e.mock_all_auths();
    let client = f.client();
    let (sk, public) = mldsa_keypair(43);
    let key = BytesN::from_array(e, &public);
    let keys = soroban_sdk::vec![e, key.clone()];
    let item = e.as_contract(&f.id, || {
        make_v4_item(
            e,
            &f.asset,
            &f.payer,
            V4ItemSpec {
                slot: 0,
                source_byte: 1,
                ed_seed: 11,
                pq_sk: &sk,
                pq_kid: &pq_registry::key_id(e, &key),
                inline_index: Some(0),
                is_private: true,
            },
        )
    });
    f.fund(40_000_000);
    let mut changed = item.clone();
    changed.terms = BytesN::from_array(e, &[8; 32]);
    assert!(
        client
            .try_checkout_v4(
                &f.payer,
                &f.oid,
                &f.asset,
                &0,
                &soroban_sdk::vec![e, changed],
                &keys,
                &None,
                &None
            )
            .is_err()
    );
    assert_eq!(client.settled(&f.payer, &f.oid), None);
    let items = soroban_sdk::vec![e, item.clone()];
    let digest = client.checkout_v4(&f.payer, &f.oid, &f.asset, &0, &items, &keys, &None, &None);
    assert_eq!(
        client.try_checkout_v4(&f.payer, &f.oid, &f.asset, &0, &items, &keys, &None, &None),
        Err(Ok(Error::AlreadySettled))
    );

    // All v4 public grants (including delegated CAP-84 payees) require SEP-53 wallet_grant.
    let mut delegated = item;
    delegated.allowed_flags = delegated.granted_flags;
    delegated.payee = f.id.clone();
    delegated.payee_mux_id = Some(42);
    delegated.pq_key_id = None;
    delegated.pq_sig = None;
    delegated.inline_pq_index = None;
    delegated.wallet_pq_binding_sig = None;
    let grant = e.as_contract(&f.id, || {
        hash::standing_grant_v4(e, &f.asset, &delegated).unwrap()
    });
    delegated.grant_signature = BytesN::from_array(
        e,
        &SigningKey::from_bytes(&[11; 32])
            .sign(&grant.to_array())
            .to_bytes(),
    );
    assert!(
        client
            .try_checkout_v4(
                &f.payer,
                &f.oid,
                &f.asset,
                &0,
                &soroban_sdk::vec![e, delegated.clone()],
                &Vec::new(e),
                &None,
                &None
            )
            .is_err()
    );
    let message = e.as_contract(&f.id, || hash::wallet_grant(e, &grant));
    let mut message_bytes = [0u8; 32];
    message.copy_into_slice(&mut message_bytes);
    delegated.grant_signature = BytesN::from_array(
        e,
        &SigningKey::from_bytes(&[11; 32])
            .sign(&message_bytes)
            .to_bytes(),
    );
    let other = soroban_sdk::vec![e, delegated];
    assert_eq!(
        client.try_checkout_v4(
            &f.payer,
            &f.oid,
            &f.asset,
            &0,
            &other,
            &Vec::new(e),
            &None,
            &None
        ),
        Err(Ok(Error::OrderConflict))
    );
    assert_eq!(
        client.settled(&f.payer, &f.oid),
        Some(Marker {
            digest,
            ledger: 101
        })
    );
    test::CALLS.with_borrow(|calls| assert_eq!(calls.as_slice(), &[40_000_000]));
}

#[test]
fn inconsistent_key_references_fail_before_settlement() {
    use pq_registry::{PqStorageKey, verify_item_pq};
    use soroban_sdk::{TryFromVal, Val, xdr::ScVal};
    let f = test::fixture(0);
    let e = &f.e;
    let (sk, public) = mldsa_keypair(44);
    let key = BytesN::from_array(e, &public);
    let kid = pq_registry::key_id(e, &key);
    let other = BytesN::from_array(e, &mldsa_keypair(45).1);
    let (owner, pop) = e.as_contract(&f.id, || {
        let mut item = make_v4_item(
            e,
            &f.asset,
            &f.payer,
            V4ItemSpec {
                slot: 0,
                source_byte: 1,
                ed_seed: 11,
                pq_sk: &sk,
                pq_kid: &kid,
                inline_index: Some(0),
                is_private: false,
            },
        );
        let owner = item.payee.clone();
        let storage_key = PqStorageKey::PqKey(owner.clone(), kid.clone());
        // Client XDR and host values must agree for checkout inputs and persistent records.
        fn check_xdr<'a, T: IntoVal<Env, Val>>(e: &Env, value: &'a T)
        where
            ScVal: TryFrom<&'a T, Error = soroban_sdk::xdr::Error>,
        {
            let host = ScVal::try_from_val(e, &value.into_val(e)).unwrap();
            assert_eq!(ScVal::try_from(value).unwrap(), host);
        }
        check_xdr(e, &storage_key);
        check_xdr(e, &item);
        check_xdr(e, &item.as_v3());
        check_xdr(e, &Key::Order(f.payer.clone(), f.oid.clone()));
        check_xdr(
            e,
            &Marker {
                digest: f.digest.clone(),
                ledger: 101,
            },
        );

        let keys = soroban_sdk::vec![e, other.clone()];
        let check = |x: &StandingItemV4| verify_item_pq(e, &x.musician, &f.digest, false, x, &keys);
        assert_eq!(check(&item), Err(Error::PqKeyMismatch));
        // Independently recompute wallet_bind_message to catch hex encoding mutations.
        let expected_bind = {
            use soroban_sdk::Bytes;
            let mut h = Bytes::from_slice(e, b"StemProof/v4/pq_key_bind\0");
            h.append(e.ledger().network_id().as_bytes());
            h.append(
                hash::contract_id(&e.current_contract_address())
                    .unwrap()
                    .as_bytes(),
            );
            h.append(item.musician.as_bytes());
            h.append(kid.as_bytes());
            let d = e.crypto().sha256(&h).to_bytes();
            let mut p = Bytes::from_slice(e, b"Stellar Signed Message:\nStemProof: bind pq key\n");
            p.extend_from_slice(hex::encode(d.to_array()).as_bytes());
            Bytes::from_array(e, &e.crypto().sha256(&p).to_bytes().to_array())
        };
        assert_eq!(
            pq_registry::wallet_bind_message(e, &item.musician, &kid).unwrap(),
            expected_bind
        );
        // Each dangling PQ field alone must be rejected when pq_key_id is None.
        item.pq_key_id = None;
        let saved_sig = item.pq_sig.clone();
        let saved_bind = item.wallet_pq_binding_sig.clone();
        item.pq_sig = None;
        item.wallet_pq_binding_sig = None;
        assert_eq!(check(&item), Err(Error::PqSignatureInvalid));
        item.inline_pq_index = None;
        item.pq_sig = saved_sig.clone();
        assert_eq!(check(&item), Err(Error::PqSignatureInvalid));
        item.pq_sig = None;
        item.wallet_pq_binding_sig = saved_bind;
        assert_eq!(check(&item), Err(Error::PqSignatureInvalid));
        item.pq_sig = None;
        item.wallet_pq_binding_sig = None;
        assert_eq!(check(&item), Ok(()));
        // A mismatched stored value must neither be used nor overwritten by registration.
        e.storage().persistent().set(&storage_key, &other);
        item.pq_key_id = Some(kid.clone());
        item.wallet_pq_binding_sig = None;
        item.pq_sig = Some(BytesN::from_array(
            e,
            &mldsa_sign(&sk, &f.digest.to_array(), pq_registry::CTX_STANDING_GRANT),
        ));
        assert_eq!(check(&item), Err(Error::PqKeyMismatch));
        let msg = pq_registry::pop_message(e, &owner, &kid).unwrap();
        (
            owner,
            BytesN::from_array(
                e,
                &mldsa_sign(&sk, &msg.to_array(), pq_registry::CTX_PQ_KEY_POP),
            ),
        )
    });
    e.mock_all_auths();
    assert_eq!(
        f.client().try_register_pq_key(&owner, &key, &pop),
        Err(Ok(Error::PqKeyMismatch))
    );
    assert_eq!(f.client().get_pq_key(&owner, &kid), Some(other));
}
