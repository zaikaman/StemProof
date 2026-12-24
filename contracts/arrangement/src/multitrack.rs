use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{Bytes, testutils::Events};
fn private_permission_message(
    e: &Env,
    grant: &BytesN<32>,
    payer: &Address,
    terms: &BytesN<32>,
) -> BytesN<32> {
    let mut b = Bytes::from_slice(e, b"StemProof/v3/private_grant\0");
    b.append(grant.as_bytes());
    b.append(hash::account(payer).unwrap().as_bytes());
    b.append(terms.as_bytes());
    let inner = e.crypto().sha256(&b).to_bytes();
    let payload = format!(
        "Stellar Signed Message:\nStemProof: sign permission\n{}",
        hex::encode(inner.to_array())
    );
    e.crypto()
        .sha256(&Bytes::from_slice(e, payload.as_bytes()))
        .to_bytes()
}
fn assert_message(actual: Bytes, expected: &BytesN<32>) {
    let mut bytes = [0u8; 32];
    actual.copy_into_slice(&mut bytes);
    assert_eq!(bytes, expected.to_array());
}
pub(super) fn sign(e: &Env, asset: &Address, mut x: StandingItem, key: u8) -> StandingItem {
    let signer = SigningKey::from_bytes(&[key; 32]);
    x.musician = BytesN::from_array(e, signer.verifying_key().as_bytes());
    let d = hash::standing_grant(e, asset, &x).unwrap();
    x.grant_signature = BytesN::from_array(e, &signer.sign(&d.to_array()).to_bytes());
    x
}
#[test]
fn private_permission_binds_payer_terms_and_exact_price() {
    let f = test::fixture(0);
    let e = &f.e;
    e.mock_all_auths();
    let key = SigningKey::from_bytes(&[42; 32]);
    let mut x = f.items.get(0).unwrap();
    x.musician = BytesN::from_array(e, key.verifying_key().as_bytes());
    x.payee = Address::from_payload(
        e,
        soroban_sdk::address_payload::AddressPayload::AccountIdPublicKeyEd25519(x.musician.clone()),
    );
    x.allowed_flags = x.granted_flags | 1024;
    e.as_contract(&f.id, || {
        let grant = hash::standing_grant(e, &f.asset, &x).unwrap();
        let expected = private_permission_message(e, &grant, &f.payer, &x.terms);
        assert_message(
            hash::wallet_private(e, &grant, &f.payer, &x.terms).unwrap(),
            &expected,
        );
        x.grant_signature = BytesN::from_array(e, &key.sign(&expected.to_array()).to_bytes());
    });
    let list = |item| soroban_sdk::vec![e, item];
    f.fund(30000000);
    let client = f.client();
    let mut changed = x.clone();
    changed.terms = BytesN::from_array(e, &[3; 32]);
    assert!(
        client
            .try_checkout(&f.payer, &f.oid, &list(changed))
            .is_err()
    );
    let mut changed = x.clone();
    changed.price += 1;
    assert!(
        client
            .try_checkout(&f.payer, &f.oid, &list(changed))
            .is_err()
    );
    assert!(
        client
            .try_checkout(&f.items.get(1).unwrap().payee, &f.oid, &list(x.clone()))
            .is_err()
    );
    test::CALLS.with_borrow(|calls| assert!(calls.is_empty()));
    client.checkout(&f.payer, &f.oid, &list(x));
}
// Run after pnpm build so both the optimized contract and browser bindings exist.
#[cfg(feature = "private-offers")]
#[test]
fn browser_signature_settles_on_compiled_candidate() {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let result = std::process::Command::new("node")
        .current_dir(root)
        .arg("scripts/fixtures/private-permission.mjs")
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        std::string::String::from_utf8_lossy(&result.stderr)
    );
    let signed: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
    for private in [false, true] {
        check_compiled_permission(&signed, private);
    }
}

#[cfg(feature = "private-offers")]
fn check_compiled_permission(signed: &serde_json::Value, private: bool) {
    let f = test::compiled(private);
    let e = &f.e;
    let bytes = |field: &str| hex::decode(signed[field].as_str().unwrap()).unwrap();
    let hash = |field: &str| BytesN::from_array(e, &bytes(field).try_into().unwrap());
    let mut x = f.items.get(0).unwrap();
    x.musician = hash("musician");
    x.payee = Address::from_str(e, signed["payee"].as_str().unwrap());
    x.terms = hash("terms");
    x.agreement_digest = hash("agreementDigest");
    x.grant_signature = BytesN::from_array(e, &bytes("grantSignature").try_into().unwrap());
    x.granted_flags = signed["grantedFlags"].as_u64().unwrap() as u32;
    x.allowed_flags = x.granted_flags | 1024;
    x.valid_until = signed["validUntil"].as_str().unwrap().parse().unwrap();
    x.price = signed["price"].as_str().unwrap().parse().unwrap();
    x.min_price = x.price;
    e.mock_all_auths();
    f.fund(x.price.into());
    let items = soroban_sdk::vec![e, x.clone()];
    let client = f.client();
    if private {
        let mut altered = x.clone();
        altered.terms = BytesN::from_array(e, &[0; 32]);
        let changed = soroban_sdk::vec![e, altered];
        assert!(client.try_checkout(&f.payer, &f.oid, &changed).is_err());
    } else {
        assert_eq!(
            client.try_checkout(&f.payer, &f.oid, &items),
            Err(Ok(Error::InvalidItems))
        );
    }
    assert!(client.settled(&f.payer, &f.oid).is_none());
    test::CALLS.with_borrow(|calls| assert!(calls.is_empty()));
    if !private {
        return;
    }
    let digest = client.checkout(&f.payer, &f.oid, &items);
    assert_eq!(digest, hash("orderDigest"));
    assert_eq!(
        client.try_checkout(&f.payer, &f.oid, &items),
        Err(Ok(Error::AlreadySettled))
    );
    e.as_contract(&f.asset, || {
        let store = e.storage().persistent();
        assert_eq!(store.get::<_, i128>(&f.payer), Some(0));
        assert_eq!(store.get::<_, i128>(&x.payee), Some(x.price.into()));
    });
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
