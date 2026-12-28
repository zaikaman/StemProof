use stellar_xdr::{ContractEvent, Limits, ReadXdr, TransactionEnvelope};
use stemproof_package::{digest, grant::LicenseOrder, signatures};
use stemproof_verification::{envelope, transfers};
#[test]
fn testnet_usdc_routing_and_tampering() {
    let row: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/receipts/usdc/order.json")).unwrap();
    let p: LicenseOrder = serde_json::from_value(row["purchase"].clone()).unwrap();
    assert_eq!(hex::encode(digest::order(&p).0), row["digest"]);
    signatures::verify_standing_grants(&p).unwrap();
    let tx =
        TransactionEnvelope::from_xdr_base64(row["envelopeXdr"].as_str().unwrap(), Limits::none())
            .unwrap();
    let events: Vec<_> = row["events"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| ContractEvent::from_xdr_base64(x.as_str().unwrap(), Limits::none()).unwrap())
        .collect();
    let (inner, _) = envelope::unwrap_inner(&tx).unwrap();
    assert_eq!(
        inner.tx.operations[0].body,
        stellar_xdr::OperationBody::InvokeHostFunction(envelope::invocation(&p))
    );
    transfers::check(&p, &events).unwrap();
    let mut changed = p.clone();
    changed.items[0].payee_mux_id = Some(stemproof_package::scalars::Decimal(0));
    assert_eq!(
        transfers::check(&changed, &events),
        Err("MUXED_PAYEE_MISMATCH")
    );
    changed = p.clone();
    changed.asset = Some(p.native_sac);
    assert_eq!(transfers::check(&changed, &events), Err("ASSET_MISMATCH"));
    let mut bad_mux_events = events.clone();
    let stellar_xdr::ContractEventBody::V0(ref mut v0) = bad_mux_events[0].body;
    v0.data = stellar_xdr::ScVal::Void;
    assert_eq!(
        transfers::check(&p, &bad_mux_events),
        Err("MUXED_PAYEE_MISMATCH")
    );

    let validators = include_bytes!("../../../fixtures/trust/testnet.toml");
    let pol = stemproof_verification::policy::read(
        include_bytes!("../../../fixtures/receipts/usdc/policy.json"),
        validators,
    )
    .unwrap();
    let mut legacy = p.clone();
    legacy.asset = None;
    assert_eq!(
        pol.check(&legacy, &pol.epoch, pol.first_ledger, 30),
        Err("ASSET_MISMATCH")
    );
    let mut bad_pol: serde_json::Value = serde_json::from_slice(include_bytes!(
        "../../../fixtures/receipts/usdc/policy.json"
    ))
    .unwrap();
    let bad_asset = bad_pol["checkout"].clone();
    bad_pol["allowedAssets"]
        .as_array_mut()
        .unwrap()
        .push(bad_asset);
    let bad_pol = serde_json::from_value(bad_pol).unwrap();
    assert_eq!(
        stemproof_verification::policy::validate_roster(bad_pol).err(),
        Some("ASSET_NOT_ALLOWED")
    );
}
