use super::{
    test::{CALLS, Fixture, fixture},
    *,
};
use soroban_sdk::testutils::{Events, Ledger, storage::Persistent};

fn archived() -> Fixture {
    let f = fixture(0);
    f.fund(120_000_000);
    f.e.mock_all_auths();
    assert_eq!(f.client().checkout(&f.payer, &f.oid, &f.items), f.digest);
    let ttl = f.e.as_contract(&f.id, || {
        f.e.storage()
            .persistent()
            .get_ttl(&Key::Order(f.payer.clone(), f.oid.clone()))
    });
    f.e.ledger().set_sequence_number(101 + ttl + 1);
    f
}

#[test]
fn restored_marker_blocks_duplicate() {
    let f = archived();
    let client = f.client();
    let marker = Marker {
        digest: f.digest.clone(),
        ledger: 101,
    };
    assert_eq!(client.settled(&f.payer, &f.oid), Some(marker.clone()));
    assert!(f.e.cost_estimate().resources().persistent_entry_rent_bumps >= 1);
    assert_eq!(
        client.try_checkout(&f.payer, &f.oid, &f.items),
        Err(Ok(Error::AlreadySettled))
    );
    assert!(f.e.events().all().events().is_empty());
    assert_eq!(client.settled(&f.payer, &f.oid), Some(marker));
    f.check_balances(60_000_000, true);
    CALLS.with_borrow(|c| assert_eq!(c.len(), 3));
}

#[test]
fn omitted_restore_key_is_not_an_absent_marker() {
    use soroban_sdk::xdr::{ScErrorCode, ScErrorType};
    let f = archived();
    // Record a footprint for a different order only. Enforcing mode forbids
    // implicit restoration of the real key outside the approved footprint.
    let result = f.e.try_as_contract::<_, soroban_sdk::Error>(&f.id, || {
        let other = BytesN::from_array(&f.e, &[42; 32]);
        let read = |oid| Checkout::settled(f.e.clone(), f.payer.clone(), oid);
        assert_eq!(read(other.clone()), None);
        f.e.host().switch_to_enforcing_storage().unwrap();
        assert_eq!(read(other), None);
        read(f.oid.clone())
    });
    assert_eq!(
        result,
        Err(Ok(soroban_sdk::Error::from_type_and_code(
            ScErrorType::Storage,
            ScErrorCode::ExceededLimit
        )))
    );
}
