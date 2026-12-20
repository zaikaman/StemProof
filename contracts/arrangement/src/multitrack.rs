use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::testutils::Events;
pub(super) fn sign(e: &Env, asset: &Address, mut x: StandingItem, key: u8) -> StandingItem {
    let signer = SigningKey::from_bytes(&[key; 32]);
    x.musician = BytesN::from_array(e, signer.verifying_key().as_bytes());
    let d = hash::standing_grant(e, asset, &x).unwrap();
    x.grant_signature = BytesN::from_array(e, &signer.sign(&d.to_array()).to_bytes());
    x
}
#[test]
fn repeated_artist_and_payee_at_multiple_sizes() {
    for n in [1, 2, 4, 8, MAX_LICENSES] {
        let f = test::fixture(0);
        let e = &f.e;
        let mut items = Vec::new(e);
        e.as_contract(&f.id, || {
            for i in 0..n {
                let mut x = f.items.get(0).unwrap();
                x.source = BytesN::from_array(e, &[i as u8; 32]);
                let mut x = sign(e, &f.asset, x, 1);
                x.slot = i;
                items.push_back(x);
            }
        });
        e.mock_all_auths();
        let total = i128::from(n) * 20000000;
        f.fund(total - 1);
        let client = f.client();
        assert!(client.try_checkout(&f.payer, &f.oid, &items).is_err());
        assert!(e.events().all().events().is_empty());
        assert_eq!(client.settled(&f.payer, &f.oid), None);
        test::CALLS.with_borrow_mut(|c| {
            assert_eq!(c.len(), n as usize);
            c.clear();
        });
        f.fund(total);
        client.checkout(&f.payer, &f.oid, &items);
        println!("{n} licenses: {:?}", e.cost_estimate().resources());
        assert_eq!(e.events().all().events().len(), n as usize + 1);
        let paid = e.as_contract(&f.asset, || {
            e.storage()
                .persistent()
                .get::<_, i128>(&items.get(0).unwrap().payee)
        });
        assert_eq!(paid, Some(total));
    }
}
