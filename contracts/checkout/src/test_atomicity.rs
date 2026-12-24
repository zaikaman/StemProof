use super::{
    test::{CALLS, Fixture, fixture},
    *,
};
use soroban_sdk::{
    IntoVal,
    testutils::{Events, MockAuthInvoke},
    xdr::{SorobanAuthorizationEntry, SorobanCredentials},
};

fn authorization(f: &Fixture, count: usize) -> SorobanAuthorizationEntry {
    transfer_authorization(f, &f.items, count)
}

fn transfer_authorization(
    f: &Fixture,
    authorized: &Vec<StandingItem>,
    count: usize,
) -> SorobanAuthorizationEntry {
    let transfers: std::vec::Vec<_> = authorized
        .iter()
        .take(count)
        .map(|x| MockAuthInvoke {
            contract: &f.asset,
            fn_name: "transfer",
            args: (f.payer.clone(), x.payee, i128::from(x.price)).into_val(&f.e),
            sub_invokes: &[],
        })
        .collect();
    SorobanAuthorizationEntry {
        credentials: SorobanCredentials::SourceAccount,
        root_invocation: MockAuthInvoke {
            contract: &f.id,
            fn_name: "checkout",
            args: (f.payer.clone(), f.oid.clone(), f.items.clone()).into_val(&f.e),
            sub_invokes: &transfers,
        }
        .into(),
    }
}

#[test]
fn exact_source_authorization_required_through_third_transfer() {
    check_source_authorization(fixture(0));
}

pub(crate) fn check_source_authorization(f: Fixture) {
    f.fund(60_000_000);
    let client = f.client();
    let reject = |items: &Vec<StandingItem>, calls: &[i128]| {
        assert!(client.try_checkout(&f.payer, &f.oid, items).is_err());
        assert!(f.e.events().all().events().is_empty());
        CALLS.with_borrow_mut(|c| {
            assert_eq!(c.as_slice(), calls);
            c.clear();
        });
        f.check_balances(60_000_000, false);
        assert_eq!(client.settled(&f.payer, &f.oid), None);
    };
    f.e.host()
        .set_source_account(f.items.get(0).unwrap().payee.try_into().unwrap())
        .unwrap();
    f.e.set_auths(&[authorization(&f, 3)]);
    reject(&f.items, &[]);
    f.e.host()
        .set_source_account((&f.payer).try_into().unwrap())
        .unwrap();
    f.e.set_auths(&[]);
    reject(&f.items, &[]);
    f.e.set_auths(&[authorization(&f, 2)]);
    reject(&f.items, &[60_000_000, 40_000_000]);
    // Keep the signed root intact. Only the last authorized transfer differs.
    for wrong_payee in [true, false] {
        let mut authorized = f.items.clone();
        let mut third = authorized.get(2).unwrap();
        if wrong_payee {
            third.payee = authorized.get(0).unwrap().payee;
        } else {
            third.price += 1;
        }
        authorized.set(2, third);
        f.e.set_auths(&[transfer_authorization(&f, &authorized, 3)]);
        reject(&f.items, &[60_000_000, 40_000_000]);
    }
    let mut changed = f.items.clone();
    let mut item = changed.get(1).unwrap();
    item.price += 1;
    changed.set(1, item);
    f.e.set_auths(&[authorization(&f, 3)]);
    reject(&changed, &[]);
    f.e.mock_all_auths();
    for source in [true, false] {
        let mut altered = f.items.clone();
        let mut x = altered.get(2).unwrap();
        let digest = BytesN::from_array(&f.e, &[23; 32]);
        if source {
            x.source = digest;
        } else {
            x.agreement_digest = digest;
        }
        altered.set(2, x);
        reject(&altered, &[]);
    }
    f.e.set_auths(&[authorization(&f, 3)]);
    assert_eq!(client.checkout(&f.payer, &f.oid, &f.items), f.digest);
    f.check_balances(0, true);
    assert_eq!(client.settled(&f.payer, &f.oid).unwrap().digest, f.digest);
    f.e.set_auths(&[authorization(&f, 3)]);
    assert_eq!(
        client.try_checkout(&f.payer, &f.oid, &f.items),
        Err(Ok(Error::AlreadySettled))
    );
    assert!(f.e.events().all().events().is_empty());
    f.check_balances(0, true);
    CALLS.with_borrow(|c| assert_eq!(c.len(), 3));
}

#[test]
fn reused_id_cannot_replace_another_digest() {
    let f = fixture(1);
    let prior = Marker {
        digest: BytesN::from_array(&f.e, &[11; 32]),
        ledger: 100,
    };
    f.e.as_contract(&f.id, || {
        f.e.storage()
            .persistent()
            .set(&Key::Order(f.payer.clone(), f.oid.clone()), &prior)
    });
    f.fund(60_000_000);
    f.e.mock_all_auths();
    let client = f.client();
    assert_eq!(
        client.try_checkout(&f.payer, &f.oid, &f.items),
        Err(Ok(Error::OrderConflict))
    );
    assert!(f.e.events().all().events().is_empty());
    assert_eq!(client.settled(&f.payer, &f.oid), Some(prior));
    f.check_balances(60_000_000, false);
    CALLS.with_borrow(|c| assert!(c.is_empty()));
}

#[test]
fn self_owned_checkout_requires_exact_external_sub_invocations_and_rolls_back_atomically() {
    let f = fixture(0);
    let self_payer = f.items.get(0).unwrap().payee;
    let mut items = f.items.clone();
    let mut s0 = items.get(0).unwrap();
    s0.price = 0;
    items.set(0, s0);

    f.e.as_contract(&f.asset, || {
        f.e.storage().persistent().set(&self_payer, &40_000_000i128)
    });
    let auth_for = |external_count: usize| -> SorobanAuthorizationEntry {
        let transfers: std::vec::Vec<_> = items
            .iter()
            .filter(|x| x.payee != self_payer)
            .take(external_count)
            .map(|x| MockAuthInvoke {
                contract: &f.asset,
                fn_name: "transfer",
                args: (self_payer.clone(), x.payee, i128::from(x.price)).into_val(&f.e),
                sub_invokes: &[],
            })
            .collect();
        SorobanAuthorizationEntry {
            credentials: SorobanCredentials::SourceAccount,
            root_invocation: MockAuthInvoke {
                contract: &f.id,
                fn_name: "checkout",
                args: (self_payer.clone(), f.oid.clone(), items.clone()).into_val(&f.e),
                sub_invokes: &transfers,
            }
            .into(),
        }
    };

    f.e.host()
        .set_source_account((&self_payer).try_into().unwrap())
        .unwrap();
    let client = f.client();

    // Missing the 2nd external transfer authorization must roll back the 1st transfer atomically.
    f.e.set_auths(&[auth_for(1)]);
    assert!(client.try_checkout(&self_payer, &f.oid, &items).is_err());
    assert!(f.e.events().all().events().is_empty());
    CALLS.with_borrow_mut(|c| {
        assert_eq!(c.as_slice(), [40_000_000]);
        c.clear();
    });
    assert_eq!(client.settled(&self_payer, &f.oid), None);
    let balance = |addr: &Address| {
        f.e.as_contract(&f.asset, || {
            f.e.storage().persistent().get::<_, i128>(addr).unwrap_or(0)
        })
    };
    assert_eq!(balance(&self_payer), 40_000_000);
    assert_eq!(balance(&items.get(1).unwrap().payee), 0);

    // Exact 2 external transfer authorizations succeed with 3 events (2 transfers + 1 settled).
    f.e.set_auths(&[auth_for(2)]);
    let digest = client.checkout(&self_payer, &f.oid, &items);
    assert_eq!(f.e.events().all().events().len(), 3);
    assert_eq!(
        f.e.as_contract(&f.id, || hash::order(
            &f.e,
            &f.asset,
            &self_payer,
            &f.oid,
            &items
        )
        .unwrap()),
        digest
    );
    assert_eq!(balance(&self_payer), 0);
    assert_eq!(balance(&items.get(1).unwrap().payee), 20_000_000);
    assert_eq!(balance(&items.get(2).unwrap().payee), 20_000_000);
    CALLS.with_borrow(|c| assert_eq!(c.len(), 2));
}
