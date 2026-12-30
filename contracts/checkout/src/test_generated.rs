use super::*;
use ed25519_dalek::{Signer, SigningKey};
use proptest::prelude::*;
use soroban_sdk::{
    IntoVal, String as S, Val, address_payload::AddressPayload, symbol_short, testutils::Events,
};
use std::collections::BTreeMap;

fn exercise(rows: &[(u8, u64)], seed: [u8; 32], measure: bool) {
    let mut f = test::fixture(0);
    if !measure {
        f.e.set_config(soroban_sdk::testutils::EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
    }
    let e = &f.e;
    let oid = BytesN::from_array(e, &seed);
    let mut items = Vec::new(e);
    let mut credits = BTreeMap::new();
    let mut dues = std::vec::Vec::new();
    let mut transfers: Vec<(Address, Vec<Val>, Val)> = Vec::new(e);
    let mut total = 0i128;
    let digest = e.as_contract(&f.id, || {
        for (i, &(who, price)) in rows.iter().enumerate() {
            let mut x = f.items.get(0).unwrap();
            x.slot = i as u32;
            x.source = BytesN::from_array(e, &[i as u8; 32]);
            x.payee = if who == 0 {
                f.payer.clone()
            } else {
                Address::from_payload(
                    e,
                    AddressPayload::AccountIdPublicKeyEd25519(BytesN::from_array(e, &[who; 32])),
                )
            };
            x.price = if who == 0 { 0 } else { price };
            x.min_price = x.price;
            let key = SigningKey::from_bytes(&[i as u8 + 1; 32]);
            x.musician = BytesN::from_array(e, key.verifying_key().as_bytes());
            let hash = hash::standing_grant(e, &f.asset, &x).unwrap();
            x.grant_signature = BytesN::from_array(e, &key.sign(&hash.to_array()).to_bytes());
            if who != 0 {
                let amount = i128::from(price);
                credits.entry(who).or_insert((x.payee.clone(), 0i128)).1 += amount;
                total += amount;
                dues.push(total);
                transfers.push_back((
                    f.asset.clone(),
                    (
                        symbol_short!("transfer"),
                        f.payer.clone(),
                        x.payee.clone(),
                        S::from_str(e, "native"),
                    )
                        .into_val(e),
                    amount.into_val(e),
                ));
            }
            items.push_back(x);
        }
        hash::order(e, &f.asset, &f.payer, &oid, &items).unwrap()
    });
    transfers.push_back((
        f.id.clone(),
        (symbol_short!("settled"), oid.clone()).into_val(e),
        digest.clone().into_val(e),
    ));
    e.mock_all_auths();
    let client = f.client();
    let check = |balance: i128, paid: bool| {
        e.as_contract(&f.asset, || {
            let get = |a: &Address| {
                e.storage()
                    .persistent()
                    .get::<_, i128>(a)
                    .unwrap_or_default()
            };
            assert_eq!(get(&f.payer), balance);
            for (address, amount) in credits.values() {
                assert_eq!(get(address), if paid { *amount } else { 0 });
            }
        });
        assert_eq!(
            client.settled(&f.payer, &oid),
            paid.then(|| Marker {
                ledger: 101,
                digest: digest.clone()
            })
        );
    };
    // Model the settlement rule from the expected transfers, independently
    // of the contract's two equivalent count and total guards.
    assert_eq!(dues.is_empty(), total == 0);
    if dues.is_empty() {
        f.fund(0);
        assert_eq!(
            client.try_checkout(&f.payer, &oid, &items),
            Err(Ok(Error::InvalidItems))
        );
        test::CALLS.with_borrow(|calls| assert!(calls.is_empty()));
        assert!(e.events().all().events().is_empty());
        check(0, false);
        return;
    }
    if !measure {
        for (index, due) in dues.iter().enumerate() {
            f.fund(due - 1);
            assert!(client.try_checkout(&f.payer, &oid, &items).is_err());
            test::CALLS.with_borrow_mut(|calls| {
                let expected: std::vec::Vec<_> = std::iter::once(0)
                    .chain(dues.iter().take(index).copied())
                    .map(|prior| due - 1 - prior)
                    .collect();
                assert_eq!(*calls, expected);
                calls.clear();
            });
            assert!(e.events().all().events().is_empty());
            check(due - 1, false);
        }
    }
    f.fund(total);
    assert_eq!(client.checkout(&f.payer, &oid, &items), digest);
    if measure {
        let r = e.cost_estimate().resources();
        println!(
            "STEMPROOF_COST {}",
            serde_json::json!({"contract":env!("CARGO_PKG_NAME"),"licenses":rows.len(),"payees":rows.iter().map(|r|r.0).collect::<std::vec::Vec<_>>(),"instructions":r.instructions,"memoryBytes":r.mem_bytes,"diskReads":r.disk_read_entries,"memoryReads":r.memory_read_entries,"writes":r.write_entries,"diskReadBytes":r.disk_read_bytes,"writeBytes":r.write_bytes})
        );
    }
    assert_eq!(e.events().all(), transfers);
    check(0, true);
    test::CALLS.with_borrow_mut(|calls| {
        assert_eq!(calls.len(), dues.len());
        calls.clear()
    });
    let mut changed = items.clone();
    let mut x = items.get(0).unwrap();
    x.terms = BytesN::from_array(e, &[99; 32]);
    changed.set(0, x);
    for (request, error) in [
        (&items, Error::AlreadySettled),
        (&changed, Error::OrderConflict),
    ] {
        assert_eq!(client.try_checkout(&f.payer, &oid, request), Err(Ok(error)));
        test::CALLS.with_borrow(|calls| assert!(calls.is_empty()));
        assert!(e.events().all().events().is_empty());
        check(0, true);
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]
    #[test]
    fn generated_settlement(seed in any::<[u8;32]>(), rows in prop::collection::vec((0u8..=4,1u64..=1_000_000_000),MIN..=MAX)){
        let mut rows=rows;
        for (i,row) in rows.iter_mut().enumerate(){
            if MIN==3 && row.0!=0{row.0=i as u8+1;}
        }
        exercise(&rows,seed,false);
    }
}

#[test]
fn settlement_boundaries() {
    for n in MIN..=MAX {
        exercise(&std::vec![(0, 0); n], [0; 32], false);
        let mut rows = std::vec![(1,1);n];
        if MIN == 3 {
            rows[1].0 = 2;
            rows[2].0 = 3;
        }
        rows[0].1 = u64::MAX - (n - 1) as u64;
        exercise(&rows, [0; 32], false);
    }
    for paid in 0..MAX {
        let mut rows = std::vec![(0,0);MAX];
        rows[paid] = (1, 1);
        exercise(&rows, [255; 32], false);
    }
}

#[test]
fn checkout_resources() {
    if MIN == 3 {
        exercise(
            &[(1, 20000000), (2, 20000000), (3, 20000000)],
            [1; 32],
            true,
        );
    } else {
        for n in [1, 2, 4, 8, 16] {
            exercise(&std::vec![(1,20000000);n], [1; 32], true);
        }
    }
}
