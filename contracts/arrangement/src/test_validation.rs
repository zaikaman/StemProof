use super::{
    test::{CALLS, fixture},
    *,
};
use soroban_sdk::testutils::{Events, Ledger};

#[test]
fn bounded_ordered_sources_from_a_plain_account() {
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
    let short = Vec::new(&f.e);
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
    while long.len() <= MAX_LICENSES {
        long.push_back(long.get(0).unwrap());
    }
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
    change(&|x| x.granted_flags = 1024, Error::InvalidItems);
    change(&|x| x.price = u64::MAX - 39_999_999, Error::InvalidItems);
    change(&|x| x.payee = f.payer.clone(), Error::InvalidItems);
    change(&|x| x.payee = f.asset.clone(), Error::InvalidItems);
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
fn enforces_item_count_and_flag_boundaries() {
    let f = fixture(0);
    let mut list = Vec::new(&f.e);
    for i in 0..MAX_LICENSES {
        let mut x = f.items.get(0).unwrap();
        x.slot = i;
        x.source = BytesN::from_array(&f.e, &[i as u8; 32]);
        list.push_back(x);
    }
    assert_eq!(validate::items(&f.e, &f.payer, &list), Ok(()));
    let mut over = list.clone();
    let mut extra = over.get(0).unwrap();
    extra.slot = MAX_LICENSES;
    extra.source = BytesN::from_array(&f.e, &[200; 32]);
    over.push_back(extra);
    assert_eq!(
        validate::items(&f.e, &f.payer, &over),
        Err(Error::InvalidItems)
    );

    let base = || {
        let mut items = f.items.clone();
        for (i, source) in [10u8, 11, 12].iter().enumerate() {
            let mut x = items.get(i as u32).unwrap();
            x.source = BytesN::from_array(&f.e, &[*source; 32]);
            items.set(i as u32, x);
        }
        items
    };
    let mut public_max = base();
    let mut x = public_max.get(2).unwrap();
    x.allowed_flags = 1023;
    x.granted_flags = 1023;
    public_max.set(2, x.clone());
    assert_eq!(validate::items(&f.e, &f.payer, &public_max), Ok(()));

    let mut private_max = base();
    let mut x = private_max.get(2).unwrap();
    x.allowed_flags = 2047;
    x.granted_flags = 1023;
    x.musician = hash::account(&x.payee).unwrap();
    private_max.set(2, x.clone());
    assert_eq!(validate::items(&f.e, &f.payer, &private_max), Ok(()));

    let mut allowed_too_high = private_max.clone();
    let mut bad = allowed_too_high.get(2).unwrap();
    bad.allowed_flags = 2048;
    allowed_too_high.set(2, bad);
    assert_eq!(
        validate::items(&f.e, &f.payer, &allowed_too_high),
        Err(Error::InvalidItems)
    );

    let mut private_mismatch = private_max.clone();
    let mut bad = private_mismatch.get(2).unwrap();
    bad.granted_flags = 126;
    private_mismatch.set(2, bad);
    assert_eq!(
        validate::items(&f.e, &f.payer, &private_mismatch),
        Err(Error::InvalidItems)
    );

    let mut private_wrong_musician = private_max.clone();
    let mut bad = private_wrong_musician.get(2).unwrap();
    bad.musician = BytesN::from_array(&f.e, &[99; 32]);
    private_wrong_musician.set(2, bad);
    assert_eq!(
        validate::items(&f.e, &f.payer, &private_wrong_musician),
        Err(Error::InvalidItems)
    );

    let mut private_wrong_price = private_max.clone();
    let mut bad = private_wrong_price.get(2).unwrap();
    bad.price = bad.min_price + 1;
    private_wrong_price.set(2, bad);
    assert_eq!(
        validate::items(&f.e, &f.payer, &private_wrong_price),
        Err(Error::InvalidItems)
    );

    let mut private_self_owned = private_max.clone();
    let mut bad = private_self_owned.get(2).unwrap();
    let payer = bad.payee.clone();
    bad.price = 0;
    private_self_owned.set(2, bad);
    assert_eq!(
        validate::items(&f.e, &payer, &private_self_owned),
        Err(Error::InvalidItems)
    );
}

#[test]
fn invalid_constructor_and_scval_conversions_fail_closed() {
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
fn wallet_account_payee_uses_wallet_grant_message() {
    use ed25519_dalek::{Signer, SigningKey};
    let f = fixture(0);
    f.fund(60_000_000);
    f.e.mock_all_auths();
    let key = SigningKey::from_bytes(&[42; 32]);
    let mut x = f.items.get(0).unwrap();
    x.musician = BytesN::from_array(&f.e, key.verifying_key().as_bytes());
    x.payee = Address::from_payload(
        &f.e,
        soroban_sdk::address_payload::AddressPayload::AccountIdPublicKeyEd25519(x.musician.clone()),
    );
    f.e.as_contract(&f.id, || {
        let grant = hash::standing_grant(&f.e, &f.asset, &x).unwrap();
        let payload = format!(
            "Stellar Signed Message:\nStemProof: publish stem\n{}",
            hex::encode(grant.to_array())
        );
        let expected =
            f.e.crypto()
                .sha256(&soroban_sdk::Bytes::from_slice(&f.e, payload.as_bytes()))
                .to_bytes();
        let message = hash::wallet_grant(&f.e, &grant);
        let mut bytes = [0; 32];
        message.copy_into_slice(&mut bytes);
        assert_eq!(bytes, expected.to_array());
        x.grant_signature = BytesN::from_array(&f.e, &key.sign(&expected.to_array()).to_bytes());
    });
    let mut items = f.items.clone();
    items.set(0, x);
    let digest = f.client().checkout(&f.payer, &f.oid, &items);
    assert_ne!(digest, f.digest);
}
