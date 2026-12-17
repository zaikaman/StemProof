use super::{
    test::{CALLS, fixture},
    *,
};
use soroban_sdk::testutils::{Events, Ledger};

#[test]
fn only_three_ordered_distinct_items_from_a_plain_account() {
    let f = fixture(0);
    f.fund(60_000_000);
    f.e.mock_all_auths();
    let client = f.client();
    let reject = |payer: &Address, list: &Vec<StandingItem>, error| {
        assert_eq!(client.try_checkout(payer, &f.oid, list), Err(Ok(error)));
        assert!(f.e.events().all().events().is_empty());
        f.check_balances(60_000_000, false);
        assert_eq!(client.settled(payer, &f.oid), None);
        CALLS.with_borrow(|c| assert!(c.is_empty()));
    };
    reject(&f.asset, &f.items, Error::InvalidItems);
    let mut short = f.items.clone();
    short.pop_back();
    reject(&f.payer, &short, Error::InvalidItems);
    let mut long = f.items.clone();
    let mut extra = f.items.get(2).unwrap();
    extra.slot = 3;
    extra.musician = BytesN::from_array(&f.e, &[7; 32]);
    extra.source = BytesN::from_array(&f.e, &[8; 32]);
    extra.payee = Address::from_payload(
        &f.e,
        soroban_sdk::address_payload::AddressPayload::AccountIdPublicKeyEd25519(
            BytesN::from_array(&f.e, &[9; 32]),
        ),
    );
    long.push_back(extra);
    reject(&f.payer, &long, Error::InvalidItems);
    let mut swapped = f.items.clone();
    swapped.set(0, f.items.get(1).unwrap());
    swapped.set(1, f.items.get(0).unwrap());
    reject(&f.payer, &swapped, Error::InvalidItems);
    let first = f.items.get(0).unwrap();
    let change = |mutate: &dyn Fn(&mut StandingItem), error| {
        let mut list = f.items.clone();
        let mut x = list.get(2).unwrap();
        mutate(&mut x);
        list.set(2, x);
        reject(&f.payer, &list, error);
    };
    change(&|x| x.slot = 256, Error::InvalidItems);
    change(&|x| x.min_price = 0, Error::InvalidItems);
    change(&|x| x.price = x.min_price - 1, Error::PriceTooLow);
    change(&|x| x.allowed_flags &= !16, Error::PermissionExceeded);
    change(&|x| x.valid_from = 2, Error::NotYetValid);
    change(&|x| x.use_code = 2, Error::InvalidItems);
    change(&|x| x.valid_from = x.valid_until, Error::InvalidItems);
    change(&|x| x.granted_flags = 256, Error::InvalidItems);
    change(&|x| x.price = u64::MAX - 39_999_999, Error::InvalidItems);
    change(&|x| x.payee = f.payer.clone(), Error::InvalidItems);
    change(&|x| x.payee = f.asset.clone(), Error::InvalidItems);
    change(&|x| x.payee = first.payee.clone(), Error::InvalidItems);
    change(
        &|x| x.musician = first.musician.clone(),
        Error::InvalidItems,
    );
    change(&|x| x.source = first.source.clone(), Error::InvalidItems);
    f.e.ledger().set_timestamp(first.valid_until);
    reject(&f.payer, &f.items, Error::Expired);
    f.e.ledger().set_timestamp(first.valid_until - 1);
    assert_eq!(client.checkout(&f.payer, &f.oid, &f.items), f.digest);
}

#[test]
fn largest_representable_sum_is_valid_before_signature_checks() {
    let f = fixture(0);
    let mut items = f.items.clone();
    let mut x = items.get(2).unwrap();
    x.price = u64::MAX - 40_000_000;
    items.set(2, x);
    assert_eq!(validate::items(&f.e, &f.payer, &items), Ok(()));
}
