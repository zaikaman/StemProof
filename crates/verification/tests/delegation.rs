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
