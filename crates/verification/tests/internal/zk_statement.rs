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
