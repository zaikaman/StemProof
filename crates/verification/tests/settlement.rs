use externalize_core::{Bundle, Network};
use stemproof_verification::{certificate::authenticate, policy::*, proof_shape::*, settlement::*};
const RAW: &str = include_str!("../../../fixtures/receipts/upstream/bundle-65802222.json");
const TRUST: &[u8] = include_bytes!("../../../fixtures/receipts/upstream/public.toml");
#[test]
fn crossed_evidence() {
    let n = Network::public();
    let mut b = Bundle::from_json(RAW).unwrap();
    let proof = authenticate(RAW.as_bytes(), TRUST, &n).unwrap();
    assert_eq!(complete(&proof), Err(Problem::Missing("transactions")));
    b.claims.push(b.claims[0].clone());
    assert!(matches!(
        authenticate(b.to_json().unwrap().as_bytes(), TRUST, &n),
        Err(Problem::Claims)
    ));
    assert!(authenticate(RAW.as_bytes(), TRUST, &Network::testnet()).is_err());
    assert!(authenticate(RAW.as_bytes(), b"", &n).is_err());
    assert!(read(b"{}", TRUST).is_err());
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let a = &cases[0]["manifest"];
    let b = &cases[1]["manifest"];
    let p = serde_json::from_value(a["purchase"].clone()).unwrap();
    let wrong: stemproof_package::scalars::Hash =
        serde_json::from_value(b["edition"]["transactionHash"].clone()).unwrap();
    assert!(verify(&p, wrong, RAW.as_bytes(), b"{}", TRUST, "unknown").is_err());
}
use sha2::{Digest, Sha256};
use stellar_xdr::*;
use stemproof_package::grant::Purchase;
use stemproof_verification::envelope;
fn purchase() -> Purchase {
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    serde_json::from_value(cases[0]["manifest"]["purchase"].clone()).unwrap()
}
#[test]
fn independent_policy() {
    let trust = include_bytes!("../../../fixtures/trust/testnet.toml");
    let mut p = purchase();
    p.network_id.0 = Network::testnet().id();
    p.native_sac = serde_json::from_value(serde_json::json!(
        "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC"
    ))
    .unwrap();
    let raw=serde_json::json!({"schema":"stemproof/policy/2","policyId":"23".repeat(32),"issuedAt":"1","networkPassphrase":Network::TESTNET,"epoch":"unit-test","firstLedger":12,"lastLedger":14,"protocol":30,"nativeSac":p.native_sac,"checkout":p.checkout,"deploymentWasmHash":"ab".repeat(32),"validatorFileSha256":hex::encode(Sha256::digest(trust)),"signers":[]}).to_string();
    let pol = read(raw.as_bytes(), trust).unwrap();
    pol.check(&p, "unit-test", 14, 30).unwrap();
    assert_eq!(pol.check(&p, "unit-test", 15, 30), Err("NO_COVERAGE"));
    assert!(pol.check(&p, "reset", 13, 30).is_err());
    assert!(pol.check(&p, "unit-test", 13, 31).is_err());
    p.checkout.0[1] ^= 1;
    assert!(pol.check(&p, "unit-test", 13, 30).is_err());
    assert!(matches!(
        read(raw.as_bytes(), TRUST),
        Err("VALIDATOR_MISMATCH")
    ));
}
#[test]
fn authorization_shape_only() {
    let mut p = purchase();
    let mut invoke = envelope::invocation(&p);
    let wrap = |op: InvokeHostFunctionOp| {
        TransactionEnvelope::Tx(TransactionV1Envelope {
            signatures: vec![DecoratedSignature::default()].try_into().unwrap(),
            tx: Transaction {
                source_account: MuxedAccount::Ed25519(Uint256(p.payer.0)),
                seq_num: SequenceNumber(2),
                cond: Preconditions::Time(TimeBounds {
                    min_time: TimePoint(1),
                    max_time: TimePoint(10),
                }),
                ext: TransactionExt::V1(Default::default()),
                operations: vec![Operation {
                    source_account: None,
                    body: OperationBody::InvokeHostFunction(op),
                }]
                .try_into()
                .unwrap(),
                ..Default::default()
            },
        })
    };
    let tx = wrap(invoke.clone());
    // Stellar Core time-bound equality: min_time <= close <= max_time (-1s, 0s, +1s).
    assert!(!envelope::matches(&p, &tx, 0)); // -1s before min_time
    assert!(envelope::matches(&p, &tx, 1)); // at min_time
    assert!(envelope::matches(&p, &tx, 5)); // inside window
    assert!(envelope::matches(&p, &tx, 9)); // -1s before max_time
    assert!(envelope::matches(&p, &tx, 10)); // 0s at max_time (allowed by Stellar Core)
    assert!(!envelope::matches(&p, &tx, 11)); // +1s after max_time

    // Fee-bump wrapped envelope matches the exact inner invocation and reports outer fee payer.
    let TransactionEnvelope::Tx(inner_v1) = tx.clone() else {
        panic!()
    };
    let sponsor = MuxedAccount::Ed25519(Uint256([7u8; 32]));
    let wrapped_ok = TransactionEnvelope::TxFeeBump(FeeBumpTransactionEnvelope {
        tx: FeeBumpTransaction {
            fee_source: sponsor.clone(),
            fee: 500,
            inner_tx: FeeBumpTransactionInnerTx::Tx(inner_v1.clone()),
            ext: FeeBumpTransactionExt::V0,
        },
        signatures: vec![DecoratedSignature::default()].try_into().unwrap(),
    });
    assert!(envelope::matches(&p, &wrapped_ok, 10));
    assert!(!envelope::matches(&p, &wrapped_ok, 11));
    assert_eq!(envelope::fee_payer(&wrapped_ok), Some(&sponsor));

    let wrapped_unsigned = TransactionEnvelope::TxFeeBump(FeeBumpTransactionEnvelope {
        tx: FeeBumpTransaction {
            fee_source: sponsor.clone(),
            fee: 500,
            inner_tx: FeeBumpTransactionInnerTx::Tx(inner_v1.clone()),
            ext: FeeBumpTransactionExt::V0,
        },
        signatures: Default::default(),
    });
    assert!(!envelope::matches(&p, &wrapped_unsigned, 5));

    let wrapped_zero_fee = TransactionEnvelope::TxFeeBump(FeeBumpTransactionEnvelope {
        tx: FeeBumpTransaction {
            fee_source: sponsor,
            fee: 0,
            inner_tx: FeeBumpTransactionInnerTx::Tx(inner_v1),
            ext: FeeBumpTransactionExt::V0,
        },
        signatures: vec![DecoratedSignature::default()].try_into().unwrap(),
    });
    assert!(!envelope::matches(&p, &wrapped_zero_fee, 5));

    let mut auth = invoke.auth[0].clone();
    auth.root_invocation.sub_invocations = Default::default();
    invoke.auth = vec![auth].try_into().unwrap();
    assert!(!envelope::matches(&p, &wrap(invoke), 5));
    p.items[0].price.0 += 1;
    assert!(!envelope::matches(&p, &tx, 5));
}
#[test]
fn return_mutation() {
    let mut b = Bundle::from_json(RAW).unwrap();
    let externalize_core::bundle::Claim::Invocation { return_value, .. } = &mut b.claims[0] else {
        panic!()
    };
    return_value.0 = ScVal::Bool(true);
    assert!(matches!(
        authenticate(b.to_json().unwrap().as_bytes(), TRUST, &Network::public()),
        Err(Problem::Invalid)
    ));
}

const POLICY: &[u8] = include_bytes!("../../../fixtures/trust/policy.json");
const VALIDATORS: &[u8] = include_bytes!("../../../fixtures/trust/validators.toml");
const EPOCH: &str = "testnet-p30-20261218-v2-1";
#[test]
fn certified_pair() {
    for (name, other, ledger) in [("a", "b", 6301558), ("b", "a", 6301576)] {
        let load = |slot: &str, f: &str| {
            std::fs::read(format!("../../fixtures/receipts/{slot}/{f}.json")).unwrap()
        };
        let order: serde_json::Value = serde_json::from_slice(&load(name, "order")).unwrap();
        let p: Purchase = serde_json::from_value(order["purchase"].clone()).unwrap();
        let tx = serde_json::from_value(order["transactionHash"].clone()).unwrap();
        let raw = load(name, "proof");
        let result = verify(&p, tx, &raw, POLICY, VALIDATORS, EPOCH).unwrap();
        assert_eq!(result.ledger, ledger);
        let mut unsupported: serde_json::Value = serde_json::from_slice(&raw).unwrap();
        unsupported["format"] = serde_json::json!("unsupported");
        assert_eq!(
            verify(
                &p,
                tx,
                &serde_json::to_vec(&unsupported).unwrap(),
                POLICY,
                VALIDATORS,
                EPOCH
            )
            .unwrap_err(),
            "UNSUPPORTED_VERSION"
        );
        for (i, (to, price)) in result.transfers.iter().enumerate() {
            assert_eq!(*to, p.items[i].payee);
            assert_eq!(*price, (i as u64 + 2) * 10_000_000)
        }
        assert_eq!(
            verify(&p, tx, &load(other, "proof"), POLICY, VALIDATORS, EPOCH).unwrap_err(),
            "WRONG_ORDER"
        );
        assert_eq!(
            verify(&p, tx, &raw, POLICY, TRUST, EPOCH).unwrap_err(),
            "VALIDATOR_MISMATCH"
        );
        let mut b = Bundle::from_json(std::str::from_utf8(&raw).unwrap()).unwrap();
        let test = |b: &Bundle| {
            verify(
                &p,
                tx,
                b.to_json().unwrap().as_bytes(),
                POLICY,
                VALIDATORS,
                EPOCH,
            )
            .unwrap_err()
        };
        b.claims.push(b.claims[0].clone());
        assert_eq!(test(&b), "INVALID_PROOF");
        b.claims.pop();
        let set = b.transactions.take();
        assert_eq!(test(&b), "PROOF_INCOMPLETE");
        b.transactions = set;
        let externalize_core::bundle::Claim::Invocation { events, .. } = &mut b.claims[0] else {
            panic!()
        };
        events.swap(0, 1);
        assert_eq!(test(&b), "INVALID_PROOF");
    }
}

#[test]
fn self_owned_envelope_and_expected_events_match_paid_external_count() {
    use stemproof_verification::transfers;

    let mut p = purchase();
    p.items[0].payee = p.payer.into();
    p.items[0].price.0 = 0;

    let one_self_invoke = envelope::invocation(&p);
    assert_eq!(
        one_self_invoke.auth[0]
            .root_invocation
            .sub_invocations
            .len(),
        2
    );
    let one_self_events = transfers::expected(&p);
    assert_eq!(one_self_events.len(), 3);
    assert!(transfers::check(&p, &one_self_events).is_ok());

    p.items[1].payee = p.payer.into();
    p.items[1].price.0 = 0;
    let two_self_invoke = envelope::invocation(&p);
    assert_eq!(
        two_self_invoke.auth[0]
            .root_invocation
            .sub_invocations
            .len(),
        1
    );
    let two_self_events = transfers::expected(&p);
    assert_eq!(two_self_events.len(), 2);
    assert!(transfers::check(&p, &two_self_events).is_ok());
}

#[test]
fn certified_v4_asset_and_muxed_transfers() {
    let row: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/receipts/usdc/order.json")).unwrap();
    let p: stemproof_package::grant::LicenseOrder =
        serde_json::from_value(row["purchase"].clone()).unwrap();
    let validators = include_bytes!("../../../fixtures/trust/validators.toml");
    let mut policy = read(
        include_bytes!("../../../fixtures/receipts/usdc/policy.json"),
        validators,
    )
    .unwrap();
    let tx = serde_json::from_value(row["txHash"].clone()).unwrap();
    let proof = include_bytes!("../../../fixtures/receipts/usdc/proof.json");
    assert_eq!(
        verify_licenses(&p, tx, proof, &policy, validators)
            .unwrap()
            .0,
        6447218
    );
    policy.allowed_assets.retain(|a| Some(*a) != p.asset);
    assert_eq!(
        verify_licenses(&p, tx, proof, &policy, validators),
        Err("ASSET_NOT_ALLOWED")
    );
}

#[test]
fn envelope_and_expected_events_support_checkout_v4_inline_pq_keys_and_muxed_payees() {
    use stellar_xdr::{OperationBody, ScVal};
    use stemproof_package::scalars::Fixed;
    use stemproof_verification::{envelope, transfers};

    let row: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/receipts/usdc/order.json")).unwrap();
    let mut p: stemproof_package::grant::LicenseOrder =
        serde_json::from_value(row["purchase"].clone()).unwrap();
    p.inline_pq_keys = vec![Fixed([7u8; 1312])];

    let op = envelope::invocation(&p);
    let OperationBody::InvokeHostFunction(invoke) = OperationBody::InvokeHostFunction(op) else {
        panic!("expected invoke");
    };
    let stellar_xdr::HostFunction::InvokeContract(call) = invoke.host_function else {
        panic!("expected contract call");
    };
    assert_eq!(call.function_name.0.as_slice(), b"checkout_v4");
    assert_eq!(call.args.len(), 8);
    assert!(matches!(call.args[2], ScVal::Address(_)));
    assert_eq!(call.args[3], ScVal::U32(0));
    let ScVal::Vec(Some(inline_keys)) = &call.args[5] else {
        panic!("expected inline_pq_keys vec");
    };
    assert_eq!(inline_keys.len(), 1);
    assert_eq!(call.args[6], ScVal::Void);
    assert_eq!(call.args[7], ScVal::Void);

    let events = transfers::expected(&p);
    assert_eq!(events.len(), 4);
    let stellar_xdr::ContractEventBody::V0(ref settled) = events[3].body;
    assert_eq!(
        settled.topics[0],
        ScVal::Symbol(stellar_xdr::ScSymbol("settled_v4".try_into().unwrap()))
    );
    assert!(transfers::check(&p, &events).is_ok());

    let mut classic = p.clone();
    classic.asset = None;
    classic.inline_pq_keys.clear();
    for item in classic.items.iter_mut() {
        item.payee = stemproof_package::scalars::Payee(item.payee.0, None);
        item.payee_mux_id = None;
    }
    let classic_op = envelope::invocation(&classic);
    let stellar_xdr::HostFunction::InvokeContract(classic_call) = classic_op.host_function else {
        panic!("expected classic contract call");
    };
    assert_eq!(classic_call.function_name.0.as_slice(), b"checkout");
    assert_eq!(classic_call.args.len(), 3);
}
