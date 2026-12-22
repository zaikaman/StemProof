use super::{
    test::{CALLS, fixture},
    *,
};
use soroban_sdk::Bytes;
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

#[test]
fn self_owned_slots_allow_zero_price_and_require_at_least_one_paid_external_slot() {
    let f = fixture(0);
    f.e.mock_all_auths();
    let client = f.client();

    // 1 self-owned slot (using slot 0's musician/payee as payer with price = 0, keeping signed min_price > 0)
    let self_payer = f.items.get(0).unwrap().payee;
    f.e.as_contract(&f.asset, || {
        f.e.storage().persistent().set(&self_payer, &40_000_000i128)
    });
    let mut one_self = f.items.clone();
    let mut slot0 = one_self.get(0).unwrap();
    slot0.price = 0;
    one_self.set(0, slot0);

    // Self-owned slot with non-zero price must be rejected.
    assert_eq!(
        client.try_checkout(&self_payer, &f.oid, &f.items),
        Err(Ok(Error::InvalidItems))
    );

    assert_eq!(validate::items(&f.e, &self_payer, &one_self), Ok(()));
    let settled = client.checkout(&self_payer, &f.oid, &one_self);
    assert_eq!(f.e.events().all().events().len(), 3);
    assert_eq!(
        f.e.as_contract(&f.id, || hash::order(
            &f.e,
            &f.asset,
            &self_payer,
            &f.oid,
            &one_self
        )
        .unwrap()),
        settled
    );
    CALLS.with_borrow(|c| assert_eq!(c.as_slice(), [40_000_000, 20_000_000]));
    let balance = |addr: &Address| {
        f.e.as_contract(&f.asset, || {
            f.e.storage().persistent().get::<_, i128>(addr).unwrap_or(0)
        })
    };
    assert_eq!(balance(&self_payer), 0);
    assert_eq!(balance(&one_self.get(1).unwrap().payee), 20_000_000);
    assert_eq!(balance(&one_self.get(2).unwrap().payee), 20_000_000);

    // Validation with min_price == 0 and price == 0 on 1 or 2 self-owned slots passes.
    let mut two_self = one_self.clone();
    let mut s0 = two_self.get(0).unwrap();
    s0.min_price = 0;
    two_self.set(0, s0.clone());
    assert_eq!(validate::items(&f.e, &self_payer, &two_self), Ok(()));

    let mut s1 = two_self.get(1).unwrap();
    s1.payee = self_payer.clone();
    s1.musician = s0.musician.clone();
    s1.min_price = 0;
    s1.price = 0;
    two_self.set(1, s1);
    assert_eq!(validate::items(&f.e, &self_payer, &two_self), Ok(()));

    // Duplicate source across 2 self-owned slots must fail.
    let mut dup_source = two_self.clone();
    let mut s1_dup = dup_source.get(1).unwrap();
    s1_dup.source = s0.source.clone();
    dup_source.set(1, s1_dup);
    assert_eq!(
        validate::items(&f.e, &self_payer, &dup_source),
        Err(Error::InvalidItems)
    );

    // 3 self-owned slots (0 paid external slots) must fail.
    let mut three_self = two_self.clone();
    let mut s2 = three_self.get(2).unwrap();
    s2.payee = self_payer.clone();
    s2.musician = s0.musician.clone();
    s2.min_price = 0;
    s2.price = 0;
    three_self.set(2, s2);
    assert_eq!(
        validate::items(&f.e, &self_payer, &three_self),
        Err(Error::InvalidItems)
    );

    // External slot with min_price == 0 must fail.
    let mut bad_ext = f.items.clone();
    let mut ext2 = bad_ext.get(2).unwrap();
    ext2.min_price = 0;
    bad_ext.set(2, ext2);
    assert_eq!(
        validate::items(&f.e, &f.payer, &bad_ext),
        Err(Error::InvalidItems)
    );
}

#[test]
fn invalid_contract_id_and_scval_conversions_are_rejected() {
    use soroban_sdk::{TryFromVal, xdr::ScVal};
    let f = fixture(0);
    assert_eq!(
        f.e.as_contract(&f.id, || hash::contract_id(&f.payer)),
        Err(Error::InvalidItems)
    );
    let item = f.items.get(0).unwrap();
    let item_val: ScVal = (&item).try_into().unwrap();
    let _: ScVal = item.clone().try_into().unwrap();
    assert_eq!(
        StandingItem::try_from_val(&f.e, &item_val).unwrap().slot,
        item.slot
    );
    let marker = Marker {
        digest: f.digest.clone(),
        ledger: 101,
    };
    let marker_val: ScVal = (&marker).try_into().unwrap();
    let _: ScVal = marker.clone().try_into().unwrap();
    assert_eq!(Marker::try_from_val(&f.e, &marker_val).unwrap(), marker);
    let key = Key::Order(f.payer.clone(), f.oid.clone());
    let key_val: ScVal = (&key).try_into().unwrap();
    let _: ScVal = Key::Order(f.payer.clone(), f.oid.clone())
        .try_into()
        .unwrap();
    let _ = Key::try_from_val(&f.e, &key_val).unwrap();
}

#[test]
fn wallet_grant_message_matches_sep53_hex_payload() {
    let f = fixture(0);
    let digest = BytesN::from_array(
        &f.e,
        &[
            0x01, 0x23, 0x45, 0x67, 0x89, 0xab, 0xcd, 0xef, 0x10, 0x00, 0xfe, 0xdc, 0xba, 0x98,
            0x76, 0x54, 0x32, 0x10, 0x0f, 0x1e, 0x2d, 0x3c, 0x4b, 0x5a, 0x69, 0x78, 0x87, 0x96,
            0xa5, 0xb4, 0xc3, 0xd2,
        ],
    );
    let expected_hex = "0123456789abcdef1000fedcba98765432100f1e2d3c4b5a69788796a5b4c3d2";
    let payload = format!(
        "Stellar Signed Message:\nStemProof: publish stem\n{}",
        expected_hex
    );
    let expected =
        f.e.crypto()
            .sha256(&Bytes::from_slice(&f.e, payload.as_bytes()))
            .to_bytes();
    let actual = hash::wallet_grant(&f.e, &digest);
    let mut bytes = [0u8; 32];
    actual.copy_into_slice(&mut bytes);
    assert_eq!(bytes, expected.to_array());
}

#[test]
fn enforces_flag_boundaries_and_validity_order() {
    let f = fixture(0);
    let mut items = f.items.clone();
    let mut x = items.get(2).unwrap();
    x.allowed_flags = 255;
    x.granted_flags = 255;
    items.set(2, x.clone());
    assert_eq!(validate::items(&f.e, &f.payer, &items), Ok(()));

    let mut too_high = items.clone();
    let mut bad = too_high.get(2).unwrap();
    bad.allowed_flags = 256;
    too_high.set(2, bad);
    assert_eq!(
        validate::items(&f.e, &f.payer, &too_high),
        Err(Error::InvalidItems)
    );

    let mut reversed = f.items.clone();
    let mut bad = reversed.get(2).unwrap();
    bad.valid_from = bad.valid_until + 1;
    reversed.set(2, bad);
    assert_eq!(
        validate::items(&f.e, &f.payer, &reversed),
        Err(Error::InvalidItems)
    );

    let mut zero_price = f.items.clone();
    let mut bad = zero_price.get(2).unwrap();
    bad.price = 0;
    bad.min_price = 0;
    zero_price.set(2, bad);
    assert_eq!(
        validate::items(&f.e, &f.payer, &zero_price),
        Err(Error::InvalidItems)
    );

    // A self-owned slot and an external slot cannot share a musician.
    let mut mixed = f.items.clone();
    let mut self_slot = mixed.get(0).unwrap();
    self_slot.payee = f.payer.clone();
    self_slot.price = 0;
    self_slot.source = BytesN::from_array(&f.e, &[31; 32]);
    mixed.set(0, self_slot.clone());
    let mut external = mixed.get(1).unwrap();
    external.musician = self_slot.musician.clone();
    external.source = BytesN::from_array(&f.e, &[32; 32]);
    mixed.set(1, external);
    assert_eq!(
        validate::items(&f.e, &f.payer, &mixed),
        Err(Error::InvalidItems)
    );
}
