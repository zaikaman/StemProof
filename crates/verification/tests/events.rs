use stellar_xdr::*;
use stemproof_package::{digest::order, grant::Purchase};
use stemproof_verification::transfers::*;
#[test]
fn exact_events() {
    let v: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let p: Purchase = serde_json::from_value(v[0]["manifest"]["purchase"].clone()).unwrap();
    let events = expected(&p);
    assert!(check(&p, &events).is_ok());
    assert!(check(&p, &events[..3]).is_err());
    let mut x = events.clone();
    x.push(events[3].clone());
    assert!(check(&p, &x).is_err());
    let mut x = events.clone();
    x.insert(1, events[0].clone());
    assert!(check(&p, &x).is_err());
    let mut x = events.clone();
    x.swap(1, 2);
    assert!(check(&p, &x).is_err());
    let mut x = events.clone();
    x[0].contract_id = x[3].contract_id.clone();
    assert!(check(&p, &x).is_err());
    for (slot, index, value) in [
        (0, 3, ScVal::Symbol(ScSymbol("native".try_into().unwrap()))),
        (3, 1, bytes(&order(&p).0)),
    ] {
        let mut x = events.clone();
        let ContractEventBody::V0(b) = &mut x[slot].body;
        let mut topics = b.topics.to_vec();
        topics[index] = value;
        b.topics = topics.try_into().unwrap();
        assert!(check(&p, &x).is_err());
    }
    let mut x = events.clone();
    let ContractEventBody::V0(b) = &mut x[1].body;
    b.data = 20000001i128.into();
    assert!(check(&p, &x).is_err());
}

// RPC metadata tests the expected ABI only. Settlement requires certified replay.
#[test]
fn captured_abi() {
    for name in ["a", "b"] {
        let read = |file: &str| -> serde_json::Value {
            serde_json::from_slice(
                &std::fs::read(format!("../../fixtures/receipts/{name}/{file}.json")).unwrap(),
            )
            .unwrap()
        };
        let order_file = read("order");
        let capture = read("capture");
        let p: Purchase = serde_json::from_value(order_file["purchase"].clone()).unwrap();
        let tx = TransactionEnvelope::from_xdr_base64(
            capture["envelopeXdr"].as_str().unwrap(),
            Limits::none(),
        )
        .unwrap();
        assert_eq!(
            hex::encode(tx.hash(p.network_id.0).unwrap()),
            capture["hash"]
        );
        assert!(stemproof_verification::envelope::matches(
            &p,
            &tx,
            match &tx {
                TransactionEnvelope::Tx(t) => match &t.tx.cond {
                    Preconditions::Time(b) => b.min_time.0,
                    _ => panic!(),
                },
                _ => panic!(),
            }
        ));
        let TransactionMeta::V4(meta) = TransactionMeta::from_xdr_base64(
            capture["resultMetaXdr"].as_str().unwrap(),
            Limits::none(),
        )
        .unwrap() else {
            panic!()
        };
        assert_eq!(
            meta.soroban_meta.unwrap().return_value,
            Some(bytes(&order(&p).0))
        );
        assert_eq!(meta.operations[0].events.as_slice(), expected(&p));
    }
}
