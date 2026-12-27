use super::*;
use soroban_sdk::symbol_short;
use soroban_sdk::{
    IntoVal, String as S, Val, contract, contractimpl,
    testutils::{Events, Ledger},
};
use std::cell::RefCell;
// This trace survives host rollback, so a failed call can prove how far it got.
thread_local! {
    pub(crate) static CALLS: RefCell<std::vec::Vec<i128>> =
        const { RefCell::new(std::vec::Vec::new()) };
}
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
pub(crate) struct Fixture {
    pub e: Env,
    pub asset: Address,
    pub id: Address,
    pub payer: Address,
    pub oid: BytesN<32>,
    pub items: Vec<StandingItem>,
    pub digest: BytesN<32>,
}

pub(crate) fn fixture(fixed: usize) -> Fixture {
    fixture_with_contract(fixed, None)
}
pub(crate) fn fixture_with_contract(fixed: usize, wasm: Option<&[u8]>) -> Fixture {
    CALLS.with_borrow_mut(|c| c.clear());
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
    e.ledger().set_timestamp(1);
    let (asset, id, payer, oid) = (
        addr(&p["nativeSac"]),
        addr(&p["checkout"]),
        addr(&p["payer"]),
        b(&p["orderId"]),
    );
    e.register_at(&asset, Asset, ());
    if let Some(bytes) = wasm {
        e.register_at(&id, bytes, (&asset,));
    } else {
        let usdc = Address::from_str(&e, test_assets::USDC);
        e.register_at(
            &id,
            Checkout,
            (
                &asset,
                &soroban_sdk::vec![&e, asset.clone(), usdc],
                &Vec::<Address>::new(&e),
                None::<FleetAdmin>,
            ),
        );
    }

    let mut items = Vec::new(&e);
    for x in p["items"].as_array().unwrap() {
        items.push_back(StandingItem {
            slot: items.len(),
            musician: b(&x["musician"]),
            source: b(&x["source"]),
            terms: b(&x["terms"]),
            price: 20000000,
            valid_until: u64::MAX - 1,
            payee: addr(&x["payee"]),
            min_price: 20000000,
            allowed_flags: 127,
            granted_flags: x["grantedFlags"].as_u64().unwrap() as u32,
            use_code: 1,
            valid_from: 1,
            agreement_digest: b(&x["agreementDigest"]),
            grant_signature: BytesN::from_array(&e, &raw(&x["grantSignature"]).try_into().unwrap()),
        });
    }
    let digest = e.as_contract(&id, || {
        for i in 0..items.len() {
            items.set(
                i,
                super::multitrack::sign(&e, &asset, items.get(i).unwrap(), i as u8),
            );
        }
        hash::order(&e, &asset, &payer, &oid, &items).unwrap()
    });

    Fixture {
        e,
        asset,
        id,
        payer,
        oid,
        items,
        digest,
    }
}

impl Fixture {
    pub fn client(&self) -> CheckoutClient<'_> {
        CheckoutClient::new(&self.e, &self.id)
    }
    pub fn fund(&self, amount: i128) {
        self.e.as_contract(&self.asset, || {
            self.e.storage().persistent().set(&self.payer, &amount)
        });
    }
    pub fn check_balances(&self, balance: i128, paid: bool) {
        let get = |a: &Address| {
            self.e.as_contract(&self.asset, || {
                self.e.storage().persistent().get::<_, i128>(a).unwrap_or(0)
            })
        };
        assert_eq!(get(&self.payer), balance);
        for x in self.items.iter() {
            assert_eq!(get(&x.payee), if paid { 20000000 } else { 0 });
        }
    }
}

fn run(f: Fixture) {
    let Fixture {
        e,
        asset,
        id,
        payer,
        oid,
        items,
        digest,
    } = &f;
    let client = f.client();
    let check = |balance: i128, paid: bool| {
        f.check_balances(balance, paid);
        assert_eq!(
            client.settled(payer, oid),
            paid.then(|| Marker {
                digest: digest.clone(),
                ledger: 101
            })
        );
    };
    let fail = |list: &Vec<StandingItem>| {
        assert!(client.try_checkout(payer, oid, list).is_err());
        assert!(e.events().all().events().is_empty());
    };
    f.fund(50000000);
    fail(items);
    check(50000000, false);
    use soroban_sdk::testutils::{MockAuth, MockAuthInvoke};
    e.mock_auths(&[MockAuth {
        address: &<Address as soroban_sdk::testutils::Address>::generate(e),
        invoke: &MockAuthInvoke {
            contract: id,
            fn_name: "checkout",
            args: (payer.clone(), oid.clone(), items.clone()).into_val(e),
            sub_invokes: &[],
        },
    }]);
    fail(items);
    check(50000000, false);
    e.mock_all_auths();
    let mut bad = items.clone();
    let mut x = bad.get(2).unwrap();
    x.grant_signature = BytesN::from_array(e, &[0; 64]);
    bad.set(2, x);
    fail(&bad);
    check(50000000, false);
    CALLS.with_borrow(|c| assert!(c.is_empty()));
    fail(items);
    CALLS.with_borrow(|c| assert_eq!(c.as_slice(), [50000000, 30000000, 10000000]));
    check(50000000, false);
    f.fund(60000000);
    assert_eq!(&client.checkout(payer, oid, items), digest);
    let mut expected: Vec<(Address, Vec<Val>, Val)> = Vec::new(e);
    for x in items.iter() {
        expected.push_back((
            asset.clone(),
            (
                symbol_short!("transfer"),
                payer.clone(),
                x.payee,
                S::from_str(e, "native"),
            )
                .into_val(e),
            20000000i128.into_val(e),
        ))
    }
    expected.push_back((
        id.clone(),
        (symbol_short!("settled"), oid.clone()).into_val(e),
        digest.clone().into_val(e),
    ));
    assert_eq!(e.events().all(), expected);
    check(0, true);
    fail(items);
    check(0, true);
    CALLS.with_borrow_mut(|c| {
        assert_eq!(c.len(), 6);
        c.clear()
    });
}
#[test]
fn atomic_checkout() {
    run(fixture(0));
    run(fixture(1))
}

#[cfg(feature = "private-offers")]
pub(crate) fn compiled(private: bool) -> Fixture {
    let dir = if private {
        "private-offers"
    } else {
        "wasm32v1-none/release"
    };
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../target")
        .join(dir)
        .join("stemproof_arrangement_checkout.wasm");
    fixture_with_contract(0, Some(&std::fs::read(path).unwrap()))
}

#[cfg(feature = "private-offers")]
#[test]
fn compiled_exact_transfer_authorization() {
    for private in [false, true] {
        super::test_atomicity::check_source_authorization(compiled(private));
    }
}

#[cfg(feature = "private-offers")]
#[test]
fn compiled_settlement_rollback_and_replay() {
    for private in [false, true] {
        run(compiled(private));
    }
}
