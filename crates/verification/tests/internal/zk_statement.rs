use super::*;
#[test]
fn certified_zk_statement_cannot_be_omitted_or_replaced() {
    use stellar_xdr::{HostFunction, OperationBody, ScVal, TransactionEnvelope};
    use stemproof_package::{confidential::Section, zk_table::SIZE};
    let (statement, data) =
        include_bytes!("../../../../fixtures/compliance/checkout.stpf").split_at(SIZE);
    let receipt = Section::decode(data).unwrap();
    let order: grant::LicenseOrder = record(receipt.order).unwrap();
    let net = externalize_core::Network::new(externalize_core::Network::TESTNET);
    let proof = authenticate(
        receipt.proof,
        include_bytes!("../../../../fixtures/trust/validators.toml"),
        &net,
    )
    .unwrap();
    let tx = complete(&proof).unwrap();
    let set = inclusion::verify_transactions(
        &net,
        proof.ledger().header(),
        &proof.bundle.transactions.as_ref().unwrap().0,
    )
    .unwrap();
    let (_, env) = set.iter().find(|(hash, _)| *hash == tx).unwrap();
    let matches = |tx: &TransactionEnvelope| {
        envelope::matches_payload(
            &order,
            tx,
            proof.ledger().close_time(),
            Some(receipt.transfer),
            Some(statement),
        )
    };
    assert!(matches(env));
    let Claim::Invocation { events, .. } = &proof.claims()[0].0 else {
        panic!()
    };
    let expected = [events[0].0.clone(), events[1].0.clone()];
    let validators = include_bytes!("../../../../fixtures/trust/validators.toml");
    let policy = policy::read(
        include_bytes!("../../../../fixtures/compliance/policy.json"),
        validators,
    )
    .unwrap();
    let verify = |p: &grant::LicenseOrder, statement: Option<&[u8]>, events: &[_; 2]| {
        confidential(
            p,
            receipt.proof,
            receipt.transfer,
            statement,
            events,
            (&policy, validators),
        )
    };
    assert!(verify(&order, Some(statement), &expected).is_some());
    assert!(verify(&order, None, &expected).is_none());
    let mut expired_policy_json: serde_json::Value = serde_json::from_slice(include_bytes!(
        "../../../../fixtures/compliance/policy.json"
    ))
    .unwrap();
    expired_policy_json["lastLedger"] = serde_json::json!(proof.ledger().sequence() - 1);
    let expired_policy = policy::read(
        &serde_json::to_vec(&expired_policy_json).unwrap(),
        validators,
    )
    .unwrap();
    assert!(
        confidential(
            &order,
            receipt.proof,
            receipt.transfer,
            Some(statement),
            &expected,
            (&expired_policy, validators),
        )
        .is_none()
    );
    let mut swapped = expected.clone();
    swapped.swap(0, 1);
    assert!(verify(&order, Some(statement), &swapped).is_none());
    let mut other: grant::LicenseOrder = record(receipt.order).unwrap();
    other.network_id.0[0] ^= 1;
    assert!(verify(&other, Some(statement), &expected).is_none());
    let TransactionEnvelope::Tx(original) = env else {
        panic!()
    };
    let mut op = original.tx.operations[0].clone();
    let replace = |body| {
        let mut changed = original.clone();
        let mut operation = changed.tx.operations[0].clone();
        operation.body = body;
        changed.tx.operations = vec![operation].try_into().unwrap();
        TransactionEnvelope::Tx(changed)
    };
    let mut empty = original.clone();
    empty.tx.operations = Default::default();
    let empty = TransactionEnvelope::Tx(empty);
    assert!(!matches(&empty));
    assert!(envelope::smart_account_auth(&empty).is_none());
    assert!(!matches(&replace(OperationBody::Inflation)));
    let OperationBody::InvokeHostFunction(ref mut invoke) = op.body else {
        panic!()
    };
    let HostFunction::InvokeContract(ref mut call) = invoke.host_function else {
        panic!()
    };
    let mut args = call.args.to_vec();
    let mut smart = invoke.clone();
    let mut entry = smart.auth[0].clone();
    entry.credentials =
        stellar_xdr::SorobanCredentials::AddressV2(stellar_xdr::SorobanAddressCredentials {
            address: stellar_xdr::ScAddress::Contract(transfers::contract(order.payer.0)),
            nonce: 1,
            signature_expiration_ledger: proof.ledger().sequence(),
            signature: ScVal::Void,
        });
    smart.auth = vec![entry].try_into().unwrap();
    assert!(!matches(&replace(OperationBody::InvokeHostFunction(smart))));
    let HostFunction::InvokeContract(ref mut call) = invoke.host_function else {
        panic!()
    };
    args[7] = ScVal::Void;
    call.args = args.clone().try_into().unwrap();
    assert!(!matches(&replace(op.body.clone())));
    let OperationBody::InvokeHostFunction(mut invoke) = op.body else {
        panic!()
    };
    let HostFunction::InvokeContract(ref mut call) = invoke.host_function else {
        panic!()
    };
    let mut other = statement.to_vec();
    other[196] ^= 1;
    args[7] = transfers::bytes(&other);
    call.args = args.try_into().unwrap();
    assert!(!matches(&replace(OperationBody::InvokeHostFunction(
        invoke.clone()
    ))));
    invoke.host_function = HostFunction::UploadContractWasm(Default::default());
    assert!(!matches(&replace(OperationBody::InvokeHostFunction(
        invoke
    ))));
}

#[test]
fn compliance_requires_a_byte_encoded_transfer_point() {
    use stellar_xdr::{Limits, ScVal, WriteXdr};
    let data = transfers::fields([
        ("proof", transfers::bytes(&[0; 8000])),
        ("payload", transfers::fields([("c_transfer", ScVal::Void)])),
    ])
    .to_xdr(Limits::none())
    .unwrap();
    assert!(crate::confidential::point(&data).is_none());
}

#[test]
fn historical_deployment_and_confidential_proof_check_each_field() {
    let validators = include_bytes!("../../../../fixtures/trust/validators.toml");
    let hist = policy::read(
        include_bytes!("../../../../fixtures/trust/policy.json"),
        validators,
    )
    .unwrap();
    // testnet-p30-20261218-v2-1 starts at ledger 6301544.
    assert_eq!(hist.check_historical_deployment(6301544), Ok(()));
    assert_eq!(
        hist.check_historical_deployment(6301542),
        Err("POLICY_MISMATCH")
    );

    let (_, data) = include_bytes!("../../../../fixtures/compliance/checkout.stpf")
        .split_at(stemproof_package::zk_table::SIZE);
    let receipt = stemproof_package::confidential::Section::decode(data).unwrap();
    let order: grant::LicenseOrder = record(receipt.order).unwrap();
    let comp = policy::read(
        include_bytes!("../../../../fixtures/compliance/policy.json"),
        validators,
    )
    .unwrap();
    assert!(comp.confidential_proof(&order).is_some());
    let mut wrong_checkout = order.clone();
    wrong_checkout.checkout.0[0] ^= 1;
    assert!(comp.confidential_proof(&wrong_checkout).is_none());
    let mut wrong_sac = order.clone();
    wrong_sac.native_sac.0[0] ^= 1;
    assert!(comp.confidential_proof(&wrong_sac).is_none());
    let mut wrong_net = order;
    wrong_net.network_id.0[0] ^= 1;
    assert!(comp.confidential_proof(&wrong_net).is_none());
}

fn strkey_g(pk: &[u8; 32]) -> String {
    let mut payload = [0u8; 35];
    payload[0] = 6 << 3;
    payload[1..33].copy_from_slice(pk);
    let mut crc = 0u16;
    for &b in &payload[..33] {
        crc ^= u16::from(b) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 {
                (crc << 1) ^ 0x1021
            } else {
                crc << 1
            };
        }
    }
    payload[33..35].copy_from_slice(&crc.to_le_bytes());
    const ALPHA: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    let mut out = String::with_capacity(56);
    for chunk in payload.chunks(5) {
        let mut buf = 0u64;
        for &b in chunk {
            buf = (buf << 8) | u64::from(b);
        }
        for i in (0..8).rev() {
            out.push(ALPHA[((buf >> (i * 5)) & 31) as usize] as char);
        }
    }
    out
}

#[allow(clippy::too_many_arguments)]
fn signed_bundle(
    sk: &ed25519_dalek::SigningKey,
    net: &externalize_core::Network,
    seq: u32,
    close: u64,
    txs: Vec<stellar_xdr::TransactionEnvelope>,
    claim_tx: [u8; 32],
    return_value: stellar_xdr::ScVal,
    events: Vec<stellar_xdr::ContractEvent>,
) -> Vec<u8> {
    use ed25519_dalek::Signer;
    use externalize_core::bundle::{Bundle, Claim, FORMAT, Hex32, Xdr};
    use sha2::{Digest, Sha256};
    use stellar_xdr::*;
    let sha = |b: &[u8]| -> [u8; 32] { Sha256::digest(b).into() };
    let pk = sk.verifying_key().to_bytes();
    let gen_set = GeneralizedTransactionSet::V1(TransactionSetV1 {
        previous_ledger_hash: Hash([0; 32]),
        phases: vec![TransactionPhase::V0(
            vec![TxSetComponent::TxsetCompTxsMaybeDiscountedFee(
                TxSetComponentTxsMaybeDiscountedFee {
                    base_fee: None,
                    txs: txs.try_into().unwrap(),
                },
            )]
            .try_into()
            .unwrap(),
        )]
        .try_into()
        .unwrap(),
    });
    let tx_set_hash = Hash(sha(&gen_set.to_xdr(Limits::none()).unwrap()));
    let transactions = TransactionHistoryEntry {
        ledger_seq: seq,
        tx_set: Default::default(),
        ext: TransactionHistoryEntryExt::V1(gen_set),
    };
    let pre = InvokeHostFunctionSuccessPreImage {
        return_value: return_value.clone(),
        events: events.clone().try_into().unwrap(),
    };
    let inv_hash = Hash(sha(&pre.to_xdr(Limits::none()).unwrap()));
    let result_set = TransactionResultSet {
        results: vec![TransactionResultPair {
            transaction_hash: Hash(claim_tx),
            result: TransactionResult {
                fee_charged: 0,
                result: TransactionResultResult::TxSuccess(
                    vec![OperationResult::OpInner(
                        OperationResultTr::InvokeHostFunction(InvokeHostFunctionResult::Success(
                            inv_hash,
                        )),
                    )]
                    .try_into()
                    .unwrap(),
                ),
                ext: TransactionResultExt::V0,
            },
        }]
        .try_into()
        .unwrap(),
    };
    let tx_set_result_hash = Hash(sha(&result_set.to_xdr(Limits::none()).unwrap()));
    let results = TransactionHistoryResultEntry {
        ledger_seq: seq,
        tx_result_set: result_set,
        ext: TransactionHistoryResultEntryExt::V0,
    };
    let scp_value = StellarValue {
        tx_set_hash,
        close_time: TimePoint(close),
        upgrades: Default::default(),
        ext: StellarValueExt::Basic,
    };
    let header = LedgerHeader {
        ledger_version: 30,
        previous_ledger_hash: Hash([0; 32]),
        scp_value: scp_value.clone(),
        tx_set_result_hash,
        bucket_list_hash: Hash([0; 32]),
        ledger_seq: seq,
        total_coins: 0,
        fee_pool: 0,
        inflation_seq: 0,
        id_pool: 0,
        base_fee: 100,
        base_reserve: 5_000_000,
        max_tx_set_size: 100,
        skip_list: [const { Hash([0; 32]) }; 4],
        ext: LedgerHeaderExt::V0,
    };
    let header_hash = Hash(sha(&header.to_xdr(Limits::none()).unwrap()));
    let next_set = GeneralizedTransactionSet::V1(TransactionSetV1 {
        previous_ledger_hash: header_hash.clone(),
        phases: Default::default(),
    });
    let next_tx_set_hash = Hash(sha(&next_set.to_xdr(Limits::none()).unwrap()));
    let next_transactions = TransactionHistoryEntry {
        ledger_seq: seq + 1,
        tx_set: Default::default(),
        ext: TransactionHistoryEntryExt::V1(next_set),
    };
    let next_value = StellarValue {
        tx_set_hash: next_tx_set_hash,
        close_time: TimePoint(close + 5),
        upgrades: Default::default(),
        ext: StellarValueExt::Basic,
    };
    let sign_entry = |slot: u32, val: &StellarValue| {
        let statement = ScpStatement {
            node_id: NodeId(PublicKey::PublicKeyTypeEd25519(Uint256(pk))),
            slot_index: u64::from(slot),
            pledges: ScpStatementPledges::Externalize(ScpStatementExternalize {
                commit: ScpBallot {
                    counter: 1,
                    value: Value(val.to_xdr(Limits::none()).unwrap().try_into().unwrap()),
                },
                n_h: 1,
                commit_quorum_set_hash: Hash([0; 32]),
            }),
        };
        let payload = externalize_core::scp::signing_payload(net, &statement).unwrap();
        let sig = sk.sign(&payload).to_bytes();
        ScpHistoryEntry::V0(ScpHistoryEntryV0 {
            quorum_sets: Default::default(),
            ledger_messages: LedgerScpMessages {
                ledger_seq: slot,
                messages: vec![ScpEnvelope {
                    statement,
                    signature: Signature(sig.to_vec().try_into().unwrap()),
                }]
                .try_into()
                .unwrap(),
            },
        })
    };
    Bundle {
        format: FORMAT.into(),
        network: net.passphrase().into(),
        ledger: Xdr(LedgerHeaderHistoryEntry {
            hash: header_hash,
            header,
            ext: LedgerHeaderHistoryEntryExt::V0,
        }),
        scp: Xdr(sign_entry(seq, &scp_value)),
        next_scp: Xdr(sign_entry(seq + 1, &next_value)),
        next_transactions: Xdr(next_transactions),
        results: Some(Xdr(results)),
        transactions: Some(Xdr(transactions)),
        claims: vec![Claim::Invocation {
            tx_hash: Hex32(claim_tx),
            op_index: 0,
            return_value: Xdr(return_value),
            events: events.into_iter().map(Xdr).collect(),
        }],
    }
    .to_json()
    .unwrap()
    .into_bytes()
}

#[test]
fn settlement_guards_reject_duplicate_tx_bounds_envelope_and_return_mismatch() {
    use sha2::{Digest, Sha256};
    use stellar_xdr::{Memo, Preconditions, TimeBounds, TimePoint, TransactionEnvelope};
    use stemproof_package::{confidential::Section, zk_table::SIZE};

    let sk = ed25519_dalek::SigningKey::from_bytes(&[0x42; 32]);
    let toml = format!(
        "network = \"testnet\"\nthreshold = 1\n\n[[org]]\nname = \"Test\"\nhome_domain = \"test.invalid\"\nthreshold = 1\nvalidators = [\"{}\"]\n",
        strkey_g(&sk.verifying_key().to_bytes())
    );
    let validators = toml.as_bytes();
    let val_hash = hex::encode(Sha256::digest(validators));
    let net = externalize_core::Network::testnet();

    // 1. bind(): duplicate tx hash in a quorum-signed transaction set must fail with WRONG_ORDER.
    let order_json: serde_json::Value =
        serde_json::from_slice(include_bytes!("../../../../fixtures/receipts/a/order.json"))
            .unwrap();
    let purchase: grant::Purchase = serde_json::from_value(order_json["purchase"].clone()).unwrap();
    let orig_tx: Hash = serde_json::from_value(order_json["transactionHash"].clone()).unwrap();
    let orig_proof = authenticate(
        include_bytes!("../../../../fixtures/receipts/a/proof.json"),
        include_bytes!("../../../../fixtures/trust/validators.toml"),
        &net,
    )
    .unwrap();
    let orig_set = inclusion::verify_transactions(
        &net,
        orig_proof.ledger().header(),
        &orig_proof.bundle.transactions.as_ref().unwrap().0,
    )
    .unwrap();
    let (_, orig_env) = orig_set.iter().find(|(h, _)| *h == orig_tx.0).unwrap();
    let Claim::Invocation {
        return_value: orig_ret,
        events: orig_ev,
        ..
    } = &orig_proof.claims()[0].0
    else {
        panic!()
    };
    let orig_events: Vec<_> = orig_ev.iter().map(|e| e.0.clone()).collect();
    let orig_close = orig_proof.ledger().close_time();
    let orig_seq = orig_proof.ledger().sequence();
    let mut bind_policy_json: serde_json::Value =
        serde_json::from_slice(include_bytes!("../../../../fixtures/trust/policy.json")).unwrap();
    let bind_epoch = bind_policy_json["epoch"].as_str().unwrap().to_owned();
    bind_policy_json["validatorFileSha256"] = serde_json::json!(val_hash);
    let bind_policy =
        policy::read(&serde_json::to_vec(&bind_policy_json).unwrap(), validators).unwrap();
    let bind_single = signed_bundle(
        &sk,
        &net,
        orig_seq,
        orig_close,
        vec![orig_env.clone()],
        orig_tx.0,
        orig_ret.0.clone(),
        orig_events.clone(),
    );
    verify_with_policy(
        &purchase,
        orig_tx,
        &bind_single,
        &bind_policy,
        validators,
        &bind_epoch,
    )
    .unwrap();
    let bind_dup = signed_bundle(
        &sk,
        &net,
        orig_seq,
        orig_close,
        vec![orig_env.clone(), orig_env.clone()],
        orig_tx.0,
        orig_ret.0.clone(),
        orig_events,
    );
    assert_eq!(
        verify_with_policy(
            &purchase,
            orig_tx,
            &bind_dup,
            &bind_policy,
            validators,
            &bind_epoch
        )
        .unwrap_err(),
        "WRONG_ORDER"
    );

    // 2. confidential(): valid_from boundary, valid_until boundary, duplicate tx, memo mismatch, wrong return.
    let (statement, data) =
        include_bytes!("../../../../fixtures/compliance/checkout.stpf").split_at(SIZE);
    let receipt = Section::decode(data).unwrap();
    let order: grant::LicenseOrder = record(receipt.order).unwrap();
    let real_proof = authenticate(
        receipt.proof,
        include_bytes!("../../../../fixtures/trust/validators.toml"),
        &net,
    )
    .unwrap();
    let real_tx = complete(&real_proof).unwrap();
    let real_set = inclusion::verify_transactions(
        &net,
        real_proof.ledger().header(),
        &real_proof.bundle.transactions.as_ref().unwrap().0,
    )
    .unwrap();
    let (_, real_env) = real_set.iter().find(|(h, _)| *h == real_tx).unwrap();
    let Claim::Invocation {
        return_value: real_ret,
        events: real_ev,
        ..
    } = &real_proof.claims()[0].0
    else {
        panic!()
    };
    let expected = [real_ev[0].0.clone(), real_ev[1].0.clone()];
    let seq = real_proof.ledger().sequence();
    let mut conf_policy_json: serde_json::Value = serde_json::from_slice(include_bytes!(
        "../../../../fixtures/compliance/policy.json"
    ))
    .unwrap();
    conf_policy_json["validatorFileSha256"] = serde_json::json!(val_hash);
    let conf_policy =
        policy::read(&serde_json::to_vec(&conf_policy_json).unwrap(), validators).unwrap();

    let mut unbounded = real_env.clone();
    if let TransactionEnvelope::Tx(ref mut v1) = unbounded {
        v1.tx.cond = Preconditions::Time(TimeBounds {
            min_time: TimePoint(0),
            max_time: TimePoint(0),
        });
    }
    let unbounded_tx = unbounded.hash(net.id()).unwrap();
    let valid_from = order.items[0].valid_from.0;
    let valid_until = order.items[0].valid_until.0;

    let run = |bundle: &[u8]| {
        confidential(
            &order,
            bundle,
            receipt.transfer,
            Some(statement),
            &expected,
            (&conf_policy, validators),
        )
    };

    // Exact valid_from boundary succeeds (kills `< -> ==` and `< -> <=`).
    let at_from = signed_bundle(
        &sk,
        &net,
        seq,
        valid_from,
        vec![unbounded.clone()],
        unbounded_tx,
        real_ret.0.clone(),
        expected.to_vec(),
    );
    assert!(run(&at_from).is_some());

    // Exact valid_until boundary fails even when tx has max_time == 0 (kills `|| -> &&`).
    let at_until = signed_bundle(
        &sk,
        &net,
        seq,
        valid_until,
        vec![unbounded.clone()],
        unbounded_tx,
        real_ret.0.clone(),
        expected.to_vec(),
    );
    assert!(run(&at_until).is_none());

    // Duplicate tx hash in txset fails (kills `hits.next().is_some() || ...`).
    let dup_tx = signed_bundle(
        &sk,
        &net,
        seq,
        valid_from,
        vec![unbounded.clone(), unbounded.clone()],
        unbounded_tx,
        real_ret.0.clone(),
        expected.to_vec(),
    );
    assert!(run(&dup_tx).is_none());

    // Envelope failing matches_payload (non-empty memo) fails even with matching return and events.
    let mut bad_memo = unbounded.clone();
    if let TransactionEnvelope::Tx(ref mut v1) = bad_memo {
        v1.tx.memo = Memo::Text("x".try_into().unwrap());
    }
    let bad_memo_tx = bad_memo.hash(net.id()).unwrap();
    let bad_memo_bundle = signed_bundle(
        &sk,
        &net,
        seq,
        valid_from,
        vec![bad_memo],
        bad_memo_tx,
        real_ret.0.clone(),
        expected.to_vec(),
    );
    assert!(run(&bad_memo_bundle).is_none());

    // Wrong return_value fails even when envelope matches and events match.
    let wrong_ret = signed_bundle(
        &sk,
        &net,
        seq,
        valid_from,
        vec![unbounded],
        unbounded_tx,
        stellar_xdr::ScVal::Bool(false),
        expected.to_vec(),
    );
    assert!(run(&wrong_ret).is_none());
}
