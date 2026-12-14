use externalize_core::{
    Bundle, Network,
    bundle::{Claim, Xdr},
};
use stemproof_verification::{certificate::*, proof_shape::*};
const RAW: &str = include_str!("../../../fixtures/receipts/upstream/bundle-65802222.json");
const TRUST: &str = include_str!("../../../fixtures/receipts/upstream/public.toml");
#[test]
fn public_replay() {
    let start = std::time::Instant::now();
    let proof = authenticate(RAW.as_bytes(), TRUST.as_bytes(), &Network::public()).unwrap();
    assert_eq!(proof.ledger().sequence(), 65802222);
    assert_eq!(proof.ledger().signers().len(), 30);
    assert!(matches!(
        proof.claims(),
        [(Claim::Invocation { op_index: 0, .. }, true)]
    ));
    assert_eq!(complete(&proof), Err(Problem::Missing("transactions")));
    println!("replay {:?}", start.elapsed());
}
#[test]
fn changed_event() {
    let mut b = Bundle::from_json(RAW).unwrap();
    let Claim::Invocation { events, .. } = &mut b.claims[0] else {
        panic!()
    };
    events.push(Xdr(Default::default()));
    let start = std::time::Instant::now();
    assert!(matches!(
        authenticate(
            b.to_json().unwrap().as_bytes(),
            TRUST.as_bytes(),
            &Network::public()
        ),
        Err(Problem::Invalid)
    ));
    println!("mutation {:?}", start.elapsed());
}
#[test]
fn boundaries() {
    for (bytes, expected) in [
        (RAW.replace("bundle/v2", "bundle/v1"), Problem::Unsupported),
        (
            RAW.replace("\"next_scp\"", "\"absent\""),
            Problem::Missing("next_scp"),
        ),
    ] {
        assert_eq!(
            authenticate(bytes.as_bytes(), TRUST.as_bytes(), &Network::public()).err(),
            Some(expected)
        );
    }
    assert!(matches!(
        authenticate(RAW.as_bytes(), TRUST.as_bytes(), &Network::testnet()),
        Err(Problem::Network)
    ));
    assert!(
        authenticate(
            &vec![0; 20 * 1024 * 1024 + 1],
            TRUST.as_bytes(),
            &Network::public()
        )
        .is_err()
    );
}
