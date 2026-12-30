use ed25519_dalek::{Signer, SigningKey};
use p256::ecdsa::{Signature as P256Sig, SigningKey as P256SigningKey};
use sha2::{Digest, Sha256};
use stellar_xdr::*;
use stemproof_package::{grant::LicenseOrder, scalars::Address};
use stemproof_verification::{
    delegation::{DelegationPolicy, auth_payload_hash, auth_payload_hash_v2, verify_auth_entry},
    envelope, transfers,
};

fn b64url_32(input: &[u8; 32]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity(43);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = *chunk.get(1).unwrap_or(&0) as u32;
        let b2 = *chunk.get(2).unwrap_or(&0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(T[((n >> 18) & 63) as usize] as char);
        out.push(T[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(T[((n >> 6) & 63) as usize] as char);
        }
        if chunk.len() > 2 {
            out.push(T[(n & 63) as usize] as char);
        }
    }
    out
}

fn build_delegate_entry(
    network_id: [u8; 32],
    smart_account: [u8; 32],
    checkout: [u8; 32],
    sk: &SigningKey,
    nonce: i64,
    exp_ledger: u32,
    is_v2: bool,
) -> SorobanAuthorizationEntry {
    let invocation = SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: ScAddress::Contract(ContractId(Hash(checkout))),
            function_name: ScSymbol("checkout_v4".try_into().unwrap()),
            args: VecM::default(),
        }),
        sub_invocations: VecM::default(),
    };
    let mut creds = SorobanAddressCredentials {
        address: ScAddress::Contract(ContractId(Hash(smart_account))),
        nonce,
        signature_expiration_ledger: exp_ledger,
        signature: ScVal::Void,
    };
    let payload = if is_v2 {
        auth_payload_hash_v2(network_id, &creds, &invocation).unwrap()
    } else {
        auth_payload_hash(network_id, &creds, &invocation).unwrap()
    };
    let sig = sk.sign(&payload).to_bytes();
    let pk = sk.verifying_key().to_bytes();
    creds.signature = ScVal::Vec(Some(ScVec(
        vec![
            ScVal::Symbol(ScSymbol("Delegate".try_into().unwrap())),
            ScVal::Map(Some(
                ScMap::sorted_from_pairs(
                    vec![
                        (
                            ScVal::Symbol(ScSymbol("delegate_pubkey".try_into().unwrap())),
                            ScVal::Bytes(ScBytes(pk.to_vec().try_into().unwrap())),
                        ),
                        (
                            ScVal::Symbol(ScSymbol("nonce".try_into().unwrap())),
                            ScVal::U64(nonce as u64),
                        ),
                        (
                            ScVal::Symbol(ScSymbol("signature".try_into().unwrap())),
                            ScVal::Bytes(ScBytes(sig.to_vec().try_into().unwrap())),
                        ),
                    ]
                    .into_iter(),
                )
                .unwrap(),
            )),
        ]
        .try_into()
        .unwrap(),
    )));
    SorobanAuthorizationEntry {
        credentials: if is_v2 {
            SorobanCredentials::AddressV2(creds)
        } else {
            SorobanCredentials::Address(creds)
        },
        root_invocation: invocation,
    }
}

fn p256_pair(seed: u8) -> (P256SigningKey, [u8; 65]) {
    let mut sk_bytes = [seed; 32];
    sk_bytes[0] = seed.max(1);
    let sk = P256SigningKey::from_bytes((&sk_bytes).into()).unwrap();
    let point = sk.verifying_key().to_sec1_point(false);
    let mut pk = [0u8; 65];
    pk.copy_from_slice(point.as_bytes());
    (sk, pk)
}

fn build_passkey_entry(
    network_id: [u8; 32],
    smart_account: [u8; 32],
    checkout: [u8; 32],
    sk: &P256SigningKey,
    nonce: i64,
    exp_ledger: u32,
) -> SorobanAuthorizationEntry {
    let invocation = SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: ScAddress::Contract(ContractId(Hash(checkout))),
            function_name: ScSymbol("checkout_v4".try_into().unwrap()),
            args: VecM::default(),
        }),
        sub_invocations: VecM::default(),
    };
    let mut creds = SorobanAddressCredentials {
        address: ScAddress::Contract(ContractId(Hash(smart_account))),
        nonce,
        signature_expiration_ledger: exp_ledger,
        signature: ScVal::Void,
    };
    let payload = auth_payload_hash_v2(network_id, &creds, &invocation).unwrap();
    let mut auth_data = [0u8; 37];
    auth_data[..32].copy_from_slice(&Sha256::digest(b"stemproof.vercel.app"));
    auth_data[32] = 0x01;
    let challenge_b64 = b64url_32(&payload);
    let client_data = format!(
        "{{\"type\":\"webauthn.get\",\"challenge\":\"{challenge_b64}\",\"origin\":\"https://stemproof.vercel.app\"}}"
    );
    let client_hash = Sha256::digest(client_data.as_bytes());
    let mut msg = Vec::with_capacity(37 + 32);
    msg.extend_from_slice(&auth_data);
    msg.extend_from_slice(&client_hash);
    let raw_sig: P256Sig = sk.sign(&msg);
    let normalized = raw_sig.normalize_s();
    let sig_bytes: [u8; 64] = normalized.to_bytes().into();
    creds.signature = ScVal::Vec(Some(ScVec(
        vec![
            ScVal::Symbol(ScSymbol("Passkey".try_into().unwrap())),
            ScVal::Map(Some(
                ScMap::sorted_from_pairs(
                    vec![
                        (
                            ScVal::Symbol(ScSymbol("authenticator_data".try_into().unwrap())),
                            ScVal::Bytes(ScBytes(auth_data.to_vec().try_into().unwrap())),
                        ),
                        (
                            ScVal::Symbol(ScSymbol("challenge_nonce".try_into().unwrap())),
                            ScVal::Bytes(ScBytes(vec![0x55; 32].try_into().unwrap())),
                        ),
                        (
                            ScVal::Symbol(ScSymbol("client_data_json".try_into().unwrap())),
                            ScVal::Bytes(ScBytes(client_data.into_bytes().try_into().unwrap())),
                        ),
                        (
                            ScVal::Symbol(ScSymbol("signature".try_into().unwrap())),
                            ScVal::Bytes(ScBytes(sig_bytes.to_vec().try_into().unwrap())),
                        ),
                    ]
                    .into_iter(),
                )
                .unwrap(),
            )),
        ]
        .try_into()
        .unwrap(),
    )));
    SorobanAuthorizationEntry {
        credentials: SorobanCredentials::AddressV2(creds),
        root_invocation: invocation,
    }
}

#[test]
fn verifies_delegation_valid_expired_revoked_and_cap_exceeded() {
    let network_id = [0xAA; 32];
    let smart_account = [0xBB; 32];
    let checkout = [0xCC; 32];
    let sk = SigningKey::from_bytes(&[7u8; 32]);
    let entry = build_delegate_entry(network_id, smart_account, checkout, &sk, 1, 500, false);

    let active_policy = DelegationPolicy {
        active: true,
        expires_at: 1_700_050_000,
        max_per_order: 12_000_000,
        spent: 5_000_000,
        cap: 15_000_000,
        rp_id_hash: Sha256::digest(b"stemproof.vercel.app").into(),
        origin_hash: Sha256::digest(b"https://stemproof.vercel.app").into(),
        root_passkey: None,
    };

    let ok = verify_auth_entry(
        network_id,
        400,
        1_700_000_000,
        checkout,
        10_000_000,
        &entry,
        Some(&active_policy),
    )
    .unwrap();
    assert_eq!(ok.code, "DELEGATION_VALID");
    assert_eq!(ok.smart_account, hex::encode(smart_account));
    assert_eq!(
        ok.delegate_id.as_deref(),
        Some(hex::encode(sk.verifying_key().to_bytes()).as_str())
    );

    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            11_000_000,
            &entry,
            Some(&active_policy),
        ),
        Err("DELEGATION_CAP_EXCEEDED")
    );
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_050_000,
            checkout,
            1_000_000,
            &entry,
            Some(&active_policy),
        ),
        Err("DELEGATION_EXPIRED")
    );
    assert_eq!(
        verify_auth_entry(
            network_id,
            501,
            1_700_000_000,
            checkout,
            1_000_000,
            &entry,
            Some(&active_policy),
        ),
        Err("DELEGATION_EXPIRED")
    );
    let revoked_policy = DelegationPolicy {
        active: false,
        ..active_policy.clone()
    };
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            1_000_000,
            &entry,
            Some(&revoked_policy),
        ),
        Err("DELEGATION_REVOKED")
    );
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            [0xDD; 32],
            1_000_000,
            &entry,
            Some(&active_policy),
        ),
        Err("WRONG_ORDER")
    );
    assert_eq!(
        verify_auth_entry(
            [0x11; 32],
            400,
            1_700_000_000,
            checkout,
            1_000_000,
            &entry,
            Some(&active_policy),
        ),
        Err("BAD_GRANT")
    );

    let v2_entry = build_delegate_entry(network_id, smart_account, checkout, &sk, 1, 500, true);
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            10_000_000,
            &v2_entry,
            Some(&active_policy),
        )
        .unwrap()
        .code,
        "DELEGATION_VALID"
    );

    // Re-wrapping a v1-signed credential as AddressV2 must fail closed.
    let mut downgraded = v2_entry;
    if let SorobanCredentials::AddressV2(ref mut c) = downgraded.credentials
        && let SorobanCredentials::Address(v1) = entry.credentials
    {
        c.signature = v1.signature;
    }
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            10_000_000,
            &downgraded,
            Some(&active_policy),
        ),
        Err("BAD_GRANT")
    );
}

#[test]
fn verifies_passkey_secp256r1_cryptographically_and_fails_closed_unpinned() {
    let network_id = [0xAA; 32];
    let smart_account = [0xBB; 32];
    let checkout = [0xCC; 32];
    let (sk, pk) = p256_pair(9);
    let (_, wrong_pk) = p256_pair(42);
    let entry = build_passkey_entry(network_id, smart_account, checkout, &sk, 7, 500);

    // Unpinned root passkey must fail closed with UNKNOWN_SIGNER.
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            1_000_000,
            &entry,
            None,
        ),
        Err("UNKNOWN_SIGNER")
    );

    // Valid pinned SEC1 secp256r1 key passes.
    let pinned = DelegationPolicy {
        active: true,
        expires_at: 1_700_050_000,
        max_per_order: 12_000_000,
        spent: 0,
        cap: 15_000_000,
        rp_id_hash: Sha256::digest(b"stemproof.vercel.app").into(),
        origin_hash: Sha256::digest(b"https://stemproof.vercel.app").into(),
        root_passkey: Some(pk),
    };
    let ok = verify_auth_entry(
        network_id,
        400,
        1_700_000_000,
        checkout,
        5_000_000,
        &entry,
        Some(&pinned),
    )
    .unwrap();
    assert!(ok.is_passkey);
    assert_eq!(ok.code, "DELEGATION_VALID");

    for invalid in [
        DelegationPolicy {
            rp_id_hash: [1; 32],
            ..pinned.clone()
        },
        DelegationPolicy {
            origin_hash: [1; 32],
            ..pinned.clone()
        },
    ] {
        assert_eq!(
            verify_auth_entry(
                network_id,
                400,
                1_700_000_000,
                checkout,
                5_000_000,
                &entry,
                Some(&invalid)
            ),
            Err("INVALID_AUTH")
        );
    }
    // Wrong pinned root key fails closed with BAD_GRANT.
    let wrong_pinned = DelegationPolicy {
        root_passkey: Some(wrong_pk),
        ..pinned
    };
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            5_000_000,
            &entry,
            Some(&wrong_pinned),
        ),
        Err("BAD_GRANT")
    );

    // High-S (non-canonical) secp256r1 passkey signature must be rejected with BAD_GRANT.
    let mut high_s_entry = entry.clone();
    if let SorobanCredentials::AddressV2(ref mut c) = high_s_entry.credentials
        && let ScVal::Vec(Some(ScVec(items))) = &c.signature
        && let ScVal::Map(Some(ScMap(entries))) = &items[1]
    {
        let mut updated = entries.to_vec();
        for e in &mut updated {
            if let ScVal::Symbol(ref sym) = e.key
                && sym.0.as_slice() == b"signature"
                && let ScVal::Bytes(ScBytes(ref b)) = e.val
            {
                let mut raw: [u8; 64] = b.as_slice().try_into().unwrap();
                const P256_N: [u8; 32] = [
                    0xff, 0xff, 0xff, 0xff, 0x00, 0x00, 0x00, 0x00, 0xff, 0xff, 0xff, 0xff, 0xff,
                    0xff, 0xff, 0xff, 0xbc, 0xe6, 0xfa, 0xad, 0xa7, 0x17, 0x9e, 0x84, 0xf3, 0xb9,
                    0xca, 0xc2, 0xfc, 0x63, 0x25, 0x51,
                ];
                let mut borrow = 0i16;
                for i in (0..32).rev() {
                    let diff = P256_N[i] as i16 - raw[32 + i] as i16 - borrow;
                    if diff < 0 {
                        raw[32 + i] = (diff + 256) as u8;
                        borrow = 1;
                    } else {
                        raw[32 + i] = diff as u8;
                        borrow = 0;
                    }
                }
                e.val = ScVal::Bytes(ScBytes(raw.to_vec().try_into().unwrap()));
            }
        }
        let mut new_items = items.to_vec();
        new_items[1] = ScVal::Map(Some(ScMap(updated.try_into().unwrap())));
        c.signature = ScVal::Vec(Some(ScVec(new_items.try_into().unwrap())));
    }
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            5_000_000,
            &high_s_entry,
            Some(&pinned),
        ),
        Err("BAD_GRANT")
    );
}

#[test]
fn envelope_matches_and_transfers_accept_sponsored_smart_account_checkout_v4() {
    let row: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/receipts/usdc/order.json")).unwrap();
    let mut p: LicenseOrder = serde_json::from_value(row["purchase"].clone()).unwrap();
    let smart_account = [0x44; 32];
    p.payer = Address(smart_account);

    let mut invoke = envelope::invocation_for(&p, true);
    let root_invocation = invoke.auth[0].root_invocation.clone();
    invoke.auth = vec![SorobanAuthorizationEntry {
        credentials: SorobanCredentials::AddressV2(SorobanAddressCredentials {
            address: ScAddress::Contract(ContractId(Hash(smart_account))),
            nonce: 9,
            signature_expiration_ledger: 999,
            signature: ScVal::Void,
        }),
        root_invocation,
    }]
    .try_into()
    .unwrap();

    let sponsor = [0x77; 32];
    let tx = TransactionEnvelope::Tx(TransactionV1Envelope {
        tx: Transaction {
            source_account: MuxedAccount::Ed25519(Uint256(sponsor)),
            fee: 1000,
            seq_num: SequenceNumber(42),
            cond: Preconditions::Time(TimeBounds {
                min_time: TimePoint(0),
                max_time: TimePoint(p.items[0].valid_until.0),
            }),
            memo: Memo::None,
            operations: vec![Operation {
                source_account: None,
                body: OperationBody::InvokeHostFunction(invoke),
            }]
            .try_into()
            .unwrap(),
            ext: TransactionExt::V1(SorobanTransactionData {
                ext: SorobanTransactionDataExt::V0,
                resources: SorobanResources {
                    footprint: LedgerFootprint {
                        read_only: VecM::default(),
                        read_write: VecM::default(),
                    },
                    instructions: 0,
                    disk_read_bytes: 0,
                    write_bytes: 0,
                },
                resource_fee: 500,
            }),
        },
        signatures: vec![DecoratedSignature {
            hint: SignatureHint([1, 2, 3, 4]),
            signature: Signature(vec![0; 64].try_into().unwrap()),
        }]
        .try_into()
        .unwrap(),
    });

    let close = p.items[0].valid_from.0;
    assert!(envelope::matches(&p, &tx, close));
    assert!(envelope::smart_account_auth(&tx).is_some());

    // Transfer events emitted with Contract `from` match check_for(..., true) and fail classic check().
    let contract_events = transfers::expected_for(&p, true);
    assert!(transfers::check_for(&p, &contract_events, true).is_ok());
    assert!(transfers::check(&p, &contract_events).is_err());
}

#[test]
fn verify_auth_entry_and_extract_delegate_reject_malformed_inputs() {
    use stemproof_verification::delegation::extract_delegate_pubkey;

    let network_id = [0xAA; 32];
    let smart_account = [0xBB; 32];
    let checkout = [0xCC; 32];
    let sk = SigningKey::from_bytes(&[7; 32]);
    let (p256_sk, p256_pk) = p256_pair(9);

    let base_delegate =
        build_delegate_entry(network_id, smart_account, checkout, &sk, 1, 500, false);
    assert_eq!(
        extract_delegate_pubkey(&base_delegate),
        Some(sk.verifying_key().to_bytes())
    );

    // Non-address credentials
    let mut source_cred = base_delegate.clone();
    source_cred.credentials = SorobanCredentials::SourceAccount;
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            1,
            &source_cred,
            None
        ),
        Err("INVALID_AUTH")
    );
    assert_eq!(extract_delegate_pubkey(&source_cred), None);

    // Account (G-address) instead of contract (C-address)
    let mut acct_cred = base_delegate.clone();
    if let SorobanCredentials::Address(ref mut c) = acct_cred.credentials {
        c.address =
            ScAddress::Account(AccountId(PublicKey::PublicKeyTypeEd25519(Uint256([1; 32]))));
    }
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            1,
            &acct_cred,
            None
        ),
        Err("INVALID_AUTH")
    );

    // Non-ContractFn root invocation
    let mut create_inv = base_delegate.clone();
    create_inv.root_invocation.function =
        SorobanAuthorizedFunction::CreateContractHostFn(CreateContractArgs {
            contract_id_preimage: ContractIdPreimage::Address(ContractIdPreimageFromAddress {
                address: ScAddress::Contract(ContractId(Hash(smart_account))),
                salt: Uint256([0; 32]),
            }),
            executable: ContractExecutable::Wasm(Hash([0; 32])),
        });
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            1,
            &create_inv,
            None
        ),
        Err("INVALID_AUTH")
    );

    // Wrong signature ScVal shapes (not vec, wrong len, wrong tag, unknown kind)
    for bad_sig in [
        ScVal::Void,
        ScVal::Vec(Some(ScVec(vec![ScVal::Void].try_into().unwrap()))),
        ScVal::Vec(Some(ScVec(
            vec![ScVal::Void, ScVal::Void].try_into().unwrap(),
        ))),
        ScVal::Vec(Some(ScVec(
            vec![
                ScVal::Symbol(ScSymbol("Other".try_into().unwrap())),
                ScVal::Map(Some(
                    ScMap::sorted_from_pairs(std::iter::empty::<(ScVal, ScVal)>()).unwrap(),
                )),
            ]
            .try_into()
            .unwrap(),
        ))),
    ] {
        let mut e = base_delegate.clone();
        if let SorobanCredentials::Address(ref mut c) = e.credentials {
            c.signature = bad_sig;
        }
        assert_eq!(
            verify_auth_entry(network_id, 400, 1_700_000_000, checkout, 1, &e, None),
            Err("INVALID_AUTH")
        );
        assert_eq!(extract_delegate_pubkey(&e), None);
    }

    // Delegate missing pubkey / missing sig / wrong lengths
    let make_del_sig = |pairs: Vec<(&str, ScVal)>| {
        ScVal::Vec(Some(ScVec(
            vec![
                ScVal::Symbol(ScSymbol("Delegate".try_into().unwrap())),
                ScVal::Map(Some(
                    ScMap::sorted_from_pairs(
                        pairs
                            .into_iter()
                            .map(|(k, v)| (ScVal::Symbol(ScSymbol(k.try_into().unwrap())), v)),
                    )
                    .unwrap(),
                )),
            ]
            .try_into()
            .unwrap(),
        )))
    };
    for bad_map in [
        make_del_sig(vec![(
            "signature",
            ScVal::Bytes(ScBytes(vec![0; 64].try_into().unwrap())),
        )]),
        make_del_sig(vec![(
            "delegate_pubkey",
            ScVal::Bytes(ScBytes(vec![0; 32].try_into().unwrap())),
        )]),
        make_del_sig(vec![
            (
                "delegate_pubkey",
                ScVal::Bytes(ScBytes(vec![0; 10].try_into().unwrap())),
            ),
            (
                "signature",
                ScVal::Bytes(ScBytes(vec![0; 64].try_into().unwrap())),
            ),
        ]),
        make_del_sig(vec![
            (
                "delegate_pubkey",
                ScVal::Bytes(ScBytes(vec![0; 32].try_into().unwrap())),
            ),
            (
                "signature",
                ScVal::Bytes(ScBytes(vec![0; 10].try_into().unwrap())),
            ),
        ]),
    ] {
        let mut e = base_delegate.clone();
        if let SorobanCredentials::Address(ref mut c) = e.credentials {
            c.signature = bad_map;
        }
        assert_eq!(
            verify_auth_entry(network_id, 400, 1_700_000_000, checkout, 1, &e, None),
            Err("INVALID_AUTH")
        );
    }
    let mut no_pk_del = base_delegate.clone();
    if let SorobanCredentials::Address(ref mut c) = no_pk_del.credentials {
        c.signature = make_del_sig(vec![(
            "signature",
            ScVal::Bytes(ScBytes(vec![0; 64].try_into().unwrap())),
        )]);
    }
    assert_eq!(extract_delegate_pubkey(&no_pk_del), None);

    // Delegate cap overflow, non-positive spend, and exceeding max_per_order
    assert_eq!(
        stemproof_verification::delegation::check_budget_bounds(true, true, 10, 20, 0, 0, 100, 100),
        Err("DELEGATION_CAP_EXCEEDED")
    );
    assert_eq!(
        stemproof_verification::delegation::check_budget_bounds(
            true, true, 10, 20, -1, 0, 100, 100
        ),
        Err("DELEGATION_CAP_EXCEEDED")
    );
    assert_eq!(
        stemproof_verification::delegation::check_budget_bounds(
            true, true, 10, 20, 10, -1, 100, 100
        ),
        Err("DELEGATION_CAP_EXCEEDED")
    );
    let tight_policy = DelegationPolicy {
        active: true,
        expires_at: 1_700_050_000,
        max_per_order: 100,
        spent: i128::MAX - 5,
        cap: i128::MAX,
        rp_id_hash: Sha256::digest(b"stemproof.vercel.app").into(),
        origin_hash: Sha256::digest(b"https://stemproof.vercel.app").into(),
        root_passkey: None,
    };
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            10,
            &base_delegate,
            Some(&tight_policy)
        ),
        Err("DELEGATION_CAP_EXCEEDED")
    );

    // Passkey malformed maps / UP flag / client_data / challenge / low-S / policy expiry & cap
    let passkey_entry = build_passkey_entry(network_id, smart_account, checkout, &p256_sk, 7, 500);
    let make_pk_sig = |pairs: Vec<(&str, ScVal)>| {
        ScVal::Vec(Some(ScVec(
            vec![
                ScVal::Symbol(ScSymbol("Passkey".try_into().unwrap())),
                ScVal::Map(Some(
                    ScMap::sorted_from_pairs(
                        pairs
                            .into_iter()
                            .map(|(k, v)| (ScVal::Symbol(ScSymbol(k.try_into().unwrap())), v)),
                    )
                    .unwrap(),
                )),
            ]
            .try_into()
            .unwrap(),
        )))
    };
    let good_auth = {
        let mut a = vec![0u8; 37];
        a[32] = 0x01;
        a
    };
    let bad_up = vec![0u8; 37];
    let good_client = format!(
        r#"{{"type":"webauthn.get","challenge":"{}"}}"#,
        b64url_32(&[0; 32])
    )
    .into_bytes();
    for bad_sig in [
        make_pk_sig(vec![]),
        make_pk_sig(vec![(
            "authenticator_data",
            ScVal::Bytes(ScBytes(good_auth.clone().try_into().unwrap())),
        )]),
        make_pk_sig(vec![
            (
                "authenticator_data",
                ScVal::Bytes(ScBytes(good_auth.clone().try_into().unwrap())),
            ),
            (
                "client_data_json",
                ScVal::Bytes(ScBytes(good_client.clone().try_into().unwrap())),
            ),
        ]),
        make_pk_sig(vec![
            (
                "authenticator_data",
                ScVal::Bytes(ScBytes(bad_up.try_into().unwrap())),
            ),
            (
                "client_data_json",
                ScVal::Bytes(ScBytes(good_client.clone().try_into().unwrap())),
            ),
            (
                "signature",
                ScVal::Bytes(ScBytes(vec![0; 64].try_into().unwrap())),
            ),
        ]),
        make_pk_sig(vec![
            (
                "authenticator_data",
                ScVal::Bytes(ScBytes(good_auth.clone().try_into().unwrap())),
            ),
            (
                "client_data_json",
                ScVal::Bytes(ScBytes(br#"{"type":"other"}"#.to_vec().try_into().unwrap())),
            ),
            (
                "signature",
                ScVal::Bytes(ScBytes(vec![0; 64].try_into().unwrap())),
            ),
        ]),
        make_pk_sig(vec![
            (
                "authenticator_data",
                ScVal::Bytes(ScBytes(good_auth.clone().try_into().unwrap())),
            ),
            (
                "client_data_json",
                ScVal::Bytes(ScBytes(good_client.try_into().unwrap())),
            ),
            (
                "signature",
                ScVal::Bytes(ScBytes(vec![0; 64].try_into().unwrap())),
            ),
        ]),
    ] {
        let mut e = passkey_entry.clone();
        if let SorobanCredentials::AddressV2(ref mut c) = e.credentials {
            c.signature = bad_sig;
        }
        assert_eq!(
            verify_auth_entry(network_id, 400, 1_700_000_000, checkout, 1, &e, None),
            Err("INVALID_AUTH")
        );
    }

    // Invalid pinned SEC1 key, expired passkey policy, and cap-exceeded passkey policy
    let bad_sec1 = DelegationPolicy {
        active: true,
        expires_at: 1_700_050_000,
        max_per_order: 12_000_000,
        spent: 0,
        cap: 15_000_000,
        rp_id_hash: Sha256::digest(b"stemproof.vercel.app").into(),
        origin_hash: Sha256::digest(b"https://stemproof.vercel.app").into(),
        root_passkey: Some([0u8; 65]),
    };
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            1,
            &passkey_entry,
            Some(&bad_sec1)
        ),
        Err("INVALID_AUTH")
    );
    let pk_policy = DelegationPolicy {
        root_passkey: Some(p256_pk),
        ..bad_sec1
    };
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_050_000,
            checkout,
            1,
            &passkey_entry,
            Some(&pk_policy)
        ),
        Err("DELEGATION_EXPIRED")
    );
    assert_eq!(
        verify_auth_entry(
            network_id,
            400,
            1_700_000_000,
            checkout,
            20_000_000,
            &passkey_entry,
            Some(&pk_policy)
        ),
        Err("DELEGATION_CAP_EXCEEDED")
    );

    // Envelope helper edge cases
    let no_ops_tx = TransactionEnvelope::Tx(TransactionV1Envelope {
        tx: Transaction {
            source_account: MuxedAccount::Ed25519(Uint256([1; 32])),
            fee: 100,
            seq_num: SequenceNumber(1),
            cond: Preconditions::None,
            memo: Memo::None,
            operations: VecM::default(),
            ext: TransactionExt::V0,
        },
        signatures: VecM::default(),
    });
    assert!(envelope::smart_account_auth(&no_ops_tx).is_none());

    let non_invoke_tx = TransactionEnvelope::Tx(TransactionV1Envelope {
        tx: Transaction {
            source_account: MuxedAccount::Ed25519(Uint256([1; 32])),
            fee: 100,
            seq_num: SequenceNumber(1),
            cond: Preconditions::None,
            memo: Memo::None,
            operations: vec![Operation {
                source_account: None,
                body: OperationBody::BumpSequence(BumpSequenceOp {
                    bump_to: SequenceNumber(2),
                }),
            }]
            .try_into()
            .unwrap(),
            ext: TransactionExt::V0,
        },
        signatures: VecM::default(),
    });
    assert!(envelope::smart_account_auth(&non_invoke_tx).is_none());
}

#[test]
fn policy_delegation_policy_resolves_root_passkey_and_delegate_pins() {
    let trust = include_bytes!("../../../fixtures/trust/testnet.toml");
    let contract_id = [0x44; 32];
    let delegate_pk = [0x55; 32];
    let (_, root_pk) = p256_pair(12);
    let root_hex = hex::encode(root_pk);
    let contract_str =
        serde_json::to_value(stemproof_package::scalars::Address::<true>(contract_id)).unwrap();
    let policy_json = serde_json::json!({
        "schema": "stemproof/policy/2",
        "policyId": "23".repeat(32),
        "issuedAt": "1",
        "networkPassphrase": externalize_core::Network::TESTNET,
        "epoch": "unit-test",
        "firstLedger": 1,
        "lastLedger": 100,
        "protocol": 30,
        "nativeSac": "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC",
        "checkout": "CDEJU4UDFYK4SBESCFYTURYSGH5HARGGIFQDX5VE2MCOOJ77EPWIWN6V",
        "deploymentWasmHash": "ab".repeat(32),
        "validatorFileSha256": hex::encode(Sha256::digest(trust)),
        "signers": [],
        "smartAccounts": [{
            "contractId": contract_str,
            "rpIdHash": hex::encode(Sha256::digest(b"stemproof.vercel.app")),
            "originHash": hex::encode(Sha256::digest(b"https://stemproof.vercel.app")),
            "rootPasskey": root_hex,
            "expiresAt": "2000",
            "maxPerOrder": "500",
            "spent": "50",
            "cap": "1000",
            "delegates": [{
                "pubkey": hex::encode(delegate_pk),
                "active": true,
                "expiresAt": "1500",
                "maxPerOrder": "200",
                "spent": "20",
                "cap": "400"
            }]
        }]
    })
    .to_string();
    let policy = stemproof_verification::policy::read(policy_json.as_bytes(), trust).unwrap();
    assert!(policy.delegation_policy([0x99; 32], None).is_none());
    let root = policy.delegation_policy(contract_id, None).unwrap();
    assert_eq!(root.root_passkey, Some(root_pk));
    assert_eq!(root.cap, 1000);
    assert_eq!(root.spent, 50);
    assert!(
        policy
            .delegation_policy(contract_id, Some([0x77; 32]))
            .is_none()
    );
    let del = policy
        .delegation_policy(contract_id, Some(delegate_pk))
        .unwrap();
    assert!(del.active);
    assert_eq!(del.cap, 400);
    assert_eq!(del.spent, 20);
    assert_eq!(del.max_per_order, 200);
    assert_eq!(del.expires_at, 1500);
    // Valid 65-byte hex with non-0x04 SEC1 prefix must not be treated as an uncompressed passkey.
    let bad_prefix_json = policy_json.replace(&root_hex, &"00".repeat(65));
    assert_ne!(bad_prefix_json, policy_json);
    let bad_prefix_policy =
        stemproof_verification::policy::read(bad_prefix_json.as_bytes(), trust).unwrap();
    assert!(
        bad_prefix_policy
            .delegation_policy(contract_id, None)
            .unwrap()
            .root_passkey
            .is_none()
    );
}

#[test]
fn settlement_verify_licenses_detail_accepts_live_testnet_x402_delegation() {
    use stemproof_package::grant::Item;
    use stemproof_package::scalars::{Decimal, Fixed};

    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/receipts/x402-testnet.json")).unwrap();
    let capture = &fixture["capture"];
    let challenge = &fixture["challenge"];
    let bundle_bytes = serde_json::to_vec(&fixture["bundle"]).unwrap();
    let tx_hash: Fixed<32> = serde_json::from_value(capture["txHash"].clone()).unwrap();
    let ledger = capture["ledger"].as_u64().unwrap() as u32;
    let tx = TransactionEnvelope::from_xdr_base64(
        capture["envelopeXdr"].as_str().unwrap(),
        Limits::none(),
    )
    .unwrap();
    let (inner, _) = envelope::unwrap_inner(&tx).unwrap();
    let OperationBody::InvokeHostFunction(invoke) = &inner.tx.operations[0].body else {
        panic!("expected InvokeHostFunction");
    };
    let HostFunction::InvokeContract(call) = &invoke.host_function else {
        panic!("expected InvokeContract");
    };
    let ScVal::Bytes(ScBytes(order_id_bytes)) = &call.args[1] else {
        panic!("expected order_id bytes");
    };
    let ScVal::Vec(Some(ScVec(raw_items))) = &call.args[4] else {
        panic!("expected items vec");
    };
    let mut items = Vec::new();
    for val in raw_items.iter() {
        let ScVal::Map(Some(ScMap(entries))) = val else {
            panic!("expected item map");
        };
        let get = |name: &str| {
            entries
                .iter()
                .find(|e| matches!(&e.key, ScVal::Symbol(s) if s.0.as_slice() == name.as_bytes()))
                .map(|e| &e.val)
                .unwrap()
        };
        let bytes32 = |v: &ScVal| -> Fixed<32> {
            let ScVal::Bytes(ScBytes(b)) = v else {
                panic!("expected bytes32");
            };
            Fixed(b.as_slice().try_into().unwrap())
        };
        let bytes64 = |v: &ScVal| -> Fixed<64> {
            let ScVal::Bytes(ScBytes(b)) = v else {
                panic!("expected bytes64");
            };
            Fixed(b.as_slice().try_into().unwrap())
        };
        let u32v = |v: &ScVal| -> u32 {
            let ScVal::U32(n) = v else {
                panic!("expected u32");
            };
            *n
        };
        let u64v = |v: &ScVal| -> Decimal {
            let ScVal::U64(n) = v else {
                panic!("expected u64");
            };
            Decimal(*n)
        };
        let payee: Address<false> = match get("payee") {
            ScVal::Address(ScAddress::Account(AccountId(PublicKey::PublicKeyTypeEd25519(k)))) => {
                Address(k.0)
            }
            _ => panic!("expected ed25519 payee"),
        };
        items.push(Item {
            slot: u32v(get("slot")) as u8,
            musician: bytes32(get("musician")),
            payee: serde_json::from_value(serde_json::to_value(payee).unwrap()).unwrap(),
            payee_mux_id: None,
            pq_key_id: None,
            inline_pq_index: None,
            pq_sig: None,
            wallet_pq_binding_sig: None,
            source: bytes32(get("source")),
            min_price: u64v(get("min_price")),
            price: u64v(get("price")),
            allowed_flags: u32v(get("allowed_flags")) as u16,
            granted_flags: u32v(get("granted_flags")) as u16,
            use_code: u32v(get("use_code")) as u8,
            valid_from: u64v(get("valid_from")),
            valid_until: u64v(get("valid_until")),
            terms: bytes32(get("terms")),
            agreement_digest: bytes32(get("agreement_digest")),
            grant_signature: bytes64(get("grant_signature")),
        });
    }
    let account_str = fixture["account"].as_str().unwrap();
    let payer_c: stemproof_package::scalars::Address<true> =
        serde_json::from_value(serde_json::json!(account_str)).unwrap();
    let native_sac: stemproof_package::scalars::Address<true> =
        serde_json::from_value(challenge["asset"].clone()).unwrap();
    let checkout: stemproof_package::scalars::Address<true> =
        serde_json::from_value(challenge["checkout"].clone()).unwrap();
    let network_id: Fixed<32> = serde_json::from_value(challenge["networkId"].clone()).unwrap();
    let order = LicenseOrder {
        network_id,
        checkout,
        native_sac,
        asset: Some(native_sac),
        payer: Address(payer_c.0),
        order_id: Fixed(order_id_bytes.as_slice().try_into().unwrap()),
        items,
        inline_pq_keys: Vec::new(),
    };
    let validators = include_bytes!("../../../fixtures/trust/validators.toml");
    let pins: serde_json::Value =
        serde_json::from_str(include_str!("../src/testnet.json")).unwrap();
    let deployment = pins
        .as_array()
        .unwrap()
        .iter()
        .find(|pin| pin[0] == challenge["epoch"] && pin[1] == challenge["checkout"])
        .unwrap();
    let policy_json = serde_json::json!({
        "schema": "stemproof/policy/2",
        "policyId": "24".repeat(32),
        "issuedAt": "1",
        "networkPassphrase": externalize_core::Network::TESTNET,
        "epoch": challenge["epoch"],
        "firstLedger": deployment[3],
        "lastLedger": ledger,
        "protocol": 30,
        "nativeSac": challenge["asset"],
        "checkout": challenge["checkout"],
        "deploymentWasmHash": deployment[2],
        "validatorFileSha256": hex::encode(Sha256::digest(validators)),
        "allowedAssets": [challenge["asset"]],
        "signers": [],
    })
    .to_string();
    let policy = stemproof_verification::policy::read(policy_json.as_bytes(), validators).unwrap();
    let (got_ledger, _) = stemproof_verification::settlement::verify_licenses(
        &order,
        tx_hash,
        &bundle_bytes,
        &policy,
        validators,
    )
    .unwrap();
    assert_eq!(got_ledger, ledger);

    // Pinned policy with a revoked delegate rejects the live delegated settlement.
    let del_hex = fixture["delegate"].as_str().unwrap();
    let (_, dummy_root) = p256_pair(5);
    let revoked_policy_json = serde_json::json!({
        "schema": "stemproof/policy/2",
        "policyId": "25".repeat(32),
        "issuedAt": "1",
        "networkPassphrase": externalize_core::Network::TESTNET,
        "epoch": challenge["epoch"],
        "firstLedger": deployment[3],
        "lastLedger": ledger,
        "protocol": 30,
        "nativeSac": challenge["asset"],
        "checkout": challenge["checkout"],
        "deploymentWasmHash": deployment[2],
        "validatorFileSha256": hex::encode(Sha256::digest(validators)),
        "allowedAssets": [challenge["asset"]],
        "signers": [],
        "smartAccounts": [{
            "contractId": account_str,
            "rpIdHash": hex::encode(Sha256::digest(b"stemproof.vercel.app")),
            "originHash": hex::encode(Sha256::digest(b"https://stemproof.vercel.app")),
            "rootPasskey": hex::encode(dummy_root),
            "expiresAt": "9999999999",
            "maxPerOrder": "100000000",
            "spent": "0",
            "cap": "1000000000",
            "delegates": [{
                "pubkey": del_hex,
                "active": false,
                "expiresAt": "9999999999",
                "maxPerOrder": "100000000",
                "spent": "0",
                "cap": "1000000000"
            }]
        }]
    })
    .to_string();
    let revoked_policy =
        stemproof_verification::policy::read(revoked_policy_json.as_bytes(), validators).unwrap();
    assert_eq!(
        stemproof_verification::settlement::verify_licenses(
            &order,
            tx_hash,
            &bundle_bytes,
            &revoked_policy,
            validators,
        ),
        Err("DELEGATION_REVOKED")
    );

    // Active delegate with cap 1 stroop below the external payout (20,000,000 stroops)
    // must fail closed; ensures self-owned filter (`x.payee != p.payer`) counts external items.
    let over_cap_json = revoked_policy_json
        .replace("\"active\":false", "\"active\":true")
        .replace("\"cap\":\"1000000000\"", "\"cap\":\"19999999\"");
    assert_ne!(over_cap_json, revoked_policy_json);
    let over_cap_policy =
        stemproof_verification::policy::read(over_cap_json.as_bytes(), validators).unwrap();
    assert_eq!(
        stemproof_verification::settlement::verify_licenses(
            &order,
            tx_hash,
            &bundle_bytes,
            &over_cap_policy,
            validators,
        ),
        Err("DELEGATION_CAP_EXCEEDED")
    );

    // Smart account envelope with SourceAccount credentials fails envelope::matches and smart_account_auth.
    let mut source_auth_tx = tx.clone();
    if let TransactionEnvelope::Tx(ref mut v1) = source_auth_tx {
        let mut ops = v1.tx.operations.to_vec();
        if let OperationBody::InvokeHostFunction(ref mut inv) = ops[0].body {
            let mut auth = inv.auth.to_vec();
            auth[0].credentials = SorobanCredentials::SourceAccount;
            inv.auth = auth.try_into().unwrap();
        }
        v1.tx.operations = ops.try_into().unwrap();
    }
    assert!(envelope::smart_account_auth(&source_auth_tx).is_none());
    assert!(!envelope::matches(
        &order,
        &source_auth_tx,
        order.items[0].valid_from.0
    ));

    // Smart account envelope with G-account Address credentials returns None from smart_account_auth.
    let mut g_auth_tx = tx.clone();
    if let TransactionEnvelope::Tx(ref mut v1) = g_auth_tx {
        let mut ops = v1.tx.operations.to_vec();
        if let OperationBody::InvokeHostFunction(ref mut inv) = ops[0].body {
            let mut auth = inv.auth.to_vec();
            if let SorobanCredentials::Address(ref mut c)
            | SorobanCredentials::AddressV2(ref mut c) = auth[0].credentials
            {
                c.address = ScAddress::Account(AccountId(PublicKey::PublicKeyTypeEd25519(
                    Uint256([1; 32]),
                )));
            }
            inv.auth = auth.try_into().unwrap();
        }
        v1.tx.operations = ops.try_into().unwrap();
    }
    assert!(envelope::smart_account_auth(&g_auth_tx).is_none());

    // Smart account envelope with mismatched host function fails envelope::matches.
    let mut wrong_fn_tx = tx;
    if let TransactionEnvelope::Tx(ref mut v1) = wrong_fn_tx {
        let mut ops = v1.tx.operations.to_vec();
        if let OperationBody::InvokeHostFunction(ref mut inv) = ops[0].body
            && let HostFunction::InvokeContract(ref mut call) = inv.host_function
        {
            call.function_name = ScSymbol("other".try_into().unwrap());
        }
        v1.tx.operations = ops.try_into().unwrap();
    }
    assert!(!envelope::matches(
        &order,
        &wrong_fn_tx,
        order.items[0].valid_from.0
    ));
}
