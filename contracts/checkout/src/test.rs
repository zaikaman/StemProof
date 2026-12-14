use super::*;
use soroban_sdk::symbol_short;
use soroban_sdk::{
    IntoVal, String as S, Val, contract, contractimpl,
    testutils::{Events, Ledger},
};
use std::cell::RefCell;
thread_local! {static CALLS:RefCell<std::vec::Vec<i128>>=const{RefCell::new(std::vec::Vec::new())};}
#[contract]
struct Asset;
#[contractimpl]
impl Asset {
    pub fn transfer(e: Env, from: Address, to: Address, amount: i128) {
        from.require_auth();
        let s = e.storage().persistent();
        let available: i128 = s.get(&from).unwrap_or(0);
        CALLS.with_borrow_mut(|calls| calls.push(available));
        assert!(available >= amount);
        s.set(&from, &(available - amount));
        let prior: i128 = s.get(&to).unwrap_or(0);
        s.set(&to, &(prior + amount));
        #[allow(deprecated)]
        e.events().publish(
            (
                symbol_short!("transfer"),
                from,
                to,
                S::from_str(&e, "native"),
            ),
            amount,
        );
    }
}
fn run(fixed: usize) {
    let e = Env::default();
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let case = &cases[fixed];
    let p = &case["manifest"]["purchase"];
    let addr = |x: &serde_json::Value| Address::from_str(&e, x.as_str().unwrap());
    let raw = |x: &serde_json::Value| hex::decode(x.as_str().unwrap()).unwrap();
    let b = |x: &serde_json::Value| BytesN::<32>::from_array(&e, &raw(x).try_into().unwrap());
    e.ledger().set_network_id(b(&p["networkId"]).to_array());
    e.ledger().set_sequence_number(101);
    let (asset, id, payer, oid) = (
        addr(&p["nativeSac"]),
        addr(&p["checkout"]),
        addr(&p["payer"]),
        b(&p["orderId"]),
    );
    e.register_at(&asset, Asset, ());
    e.register_at(&id, Checkout, (&asset,));
    let client = CheckoutClient::new(&e, &id);
    let mut items = Vec::new(&e);
    for x in p["items"].as_array().unwrap() {
        items.push_back(Item {
            slot: items.len(),
            musician: b(&x["musician"]),
            source: b(&x["source"]),
            terms: b(&x["terms"]),
            price: 20000000,
            accept_before: u64::MAX - 1,
            payee: addr(&x["payee"]),
            signature: BytesN::from_array(&e, &raw(&x["signature"]).try_into().unwrap()),
        });
    }
    let digest = b(&case["vectors"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["label"] == "order")
        .unwrap()["digest"]);
    let fund = |n: i128| e.as_contract(&asset, || e.storage().persistent().set(&payer, &n));
    let check = |balance: i128, paid: bool| {
        let get = |a: &Address| {
            e.as_contract(&asset, || {
                e.storage().persistent().get::<_, i128>(a).unwrap_or(0)
            })
        };
        assert_eq!(get(&payer), balance);
        for x in items.iter() {
            assert_eq!(get(&x.payee), if paid { 20000000 } else { 0 });
        }
        assert_eq!(
            client.settled(&payer, &oid),
            paid.then(|| Marker {
                digest: digest.clone(),
                ledger: 101
            })
        );
    };
    let fail = |list: &Vec<Item>| {
        assert!(client.try_checkout(&payer, &oid, list).is_err());
        assert!(e.events().all().events().is_empty());
    };
    fund(50000000);
    fail(&items);
    check(50000000, false);
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    e.mock_auths(&[MockAuth {
        address: &<Address as soroban_sdk::testutils::Address>::generate(&e),
        invoke: &MockAuthInvoke {
            contract: &id,
            fn_name: "checkout",
            args: (payer.clone(), oid.clone(), items.clone()).into_val(&e),
            sub_invokes: &[],
        },
    }]);
    fail(&items);
    check(50000000, false);
    e.mock_all_auths();
    for case in 0..9 {
        let mut list = items.clone();
        let mut x = list.get(2).unwrap();
        let first = list.get(0).unwrap();
        match case {
            0 => x.slot = 256,
            1 => x.price = 0,
            2 => x.price = u64::MAX,
            3 => x.payee = payer.clone(),
            4 => x.payee = first.payee,
            5 => x.musician = first.musician,
            6 => x.source = first.source,
            7 => x.payee = asset.clone(),
            _ => x.accept_before = e.ledger().timestamp(),
        }
        list.set(2, x);
        let error = if case == 8 {
            Error::Expired
        } else {
            Error::InvalidItems
        };
        assert_eq!(client.try_checkout(&payer, &oid, &list), Err(Ok(error)));
        assert!(e.events().all().events().is_empty());
        check(50000000, false);
    }
    let mut bad = items.clone();
    let mut x = bad.get(2).unwrap();
    x.signature = BytesN::from_array(&e, &[0; 64]);
    bad.set(2, x);
    fail(&bad);
    check(50000000, false);
    CALLS.with_borrow(|c| assert!(c.is_empty()));
    fail(&items);
    CALLS.with_borrow(|c| assert_eq!(c.as_slice(), [50000000, 30000000, 10000000]));
    check(50000000, false);
    fund(60000000);
    assert_eq!(client.checkout(&payer, &oid, &items), digest);
    let mut expected: Vec<(Address, Vec<Val>, Val)> = Vec::new(&e);
    for x in items.iter() {
        expected.push_back((
            asset.clone(),
            (
                symbol_short!("transfer"),
                payer.clone(),
                x.payee,
                S::from_str(&e, "native"),
            )
                .into_val(&e),
            20000000i128.into_val(&e),
        ))
    }
    expected.push_back((
        id,
        (symbol_short!("settled"), oid.clone()).into_val(&e),
        digest.clone().into_val(&e),
    ));
    assert_eq!(e.events().all(), expected);
    check(0, true);
    fail(&items);
    check(0, true);
    CALLS.with_borrow_mut(|c| {
        assert_eq!(c.len(), 6);
        c.clear()
    });
}
#[test]
fn atomic_checkout() {
    run(0);
    run(1)
}
