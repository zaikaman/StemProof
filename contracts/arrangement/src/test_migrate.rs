use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    Bytes, Executable, IntoVal,
    address_payload::AddressPayload,
    testutils::MockAuthInvoke,
    xdr::{self, Limits, WriteXdr},
};
use std::{fs, rc::Rc};

fn wasm(dir: &str) -> &'static std::vec::Vec<u8> {
    use std::sync::OnceLock;
    static PRIOR: OnceLock<std::vec::Vec<u8>> = OnceLock::new();
    static NEXT: OnceLock<std::vec::Vec<u8>> = OnceLock::new();
    let (cache, features) = match dir {
        "fleet-prior" => (&PRIOR, "fleet"),
        "fleet-next" => (&NEXT, "fleet,smart-account-payer"),
        _ => unreachable!(),
    };
    cache.get_or_init(|| {
        // The operator rehearsal supplies hash-checked, optimized artifacts.
        // Native and mutation tests must exercise their own checkout's source.
        let path = if std::env::var_os("FLEET_SNAPSHOT_DIR").is_some() {
            format!("../../target/{dir}")
        } else {
            let out = format!("../../target/{dir}/source");
            let status = std::process::Command::new("stellar")
                .env("CARGO_TARGET_DIR", "../../target/fleet/source")
                .env("CARGO_NET_OFFLINE", "true")
                .args([
                    "contract",
                    "build",
                    "--locked",
                    "--out-dir",
                    &out,
                    "--features",
                    features,
                ])
                .status()
                .expect("install Stellar CLI 30.0.1 on PATH");
            assert!(status.success());
            out
        };
        fs::read(format!("{path}/stemproof_arrangement_checkout.wasm")).unwrap()
    })
}

fn account(e: &Env, key: &SigningKey) -> Address {
    let public = key.verifying_key().to_bytes();
    let id = xdr::AccountId(xdr::PublicKey::PublicKeyTypeEd25519(xdr::Uint256(public)));
    let entry = xdr::LedgerEntry {
        data: xdr::LedgerEntryData::Account(xdr::AccountEntry {
            account_id: id,
            thresholds: xdr::Thresholds([1; 4]),
            ..Default::default()
        }),
        ..Default::default()
    };
    e.host()
        .add_ledger_entry(&Rc::new(entry.to_key()), &Rc::new(entry), None)
        .unwrap();
    Address::from_payload(
        e,
        AddressPayload::AccountIdPublicKeyEd25519(BytesN::from_array(e, &public)),
    )
}

// Use the host's real classic-account signature and nonce checks for governance.
fn approval(
    key: &SigningKey,
    nonce: i64,
    root: &Address,
    hash: &BytesN<32>,
    data: &Bytes,
) -> xdr::SorobanAuthorizationEntry {
    let e = root.env();
    let invocation = xdr::SorobanAuthorizedInvocation::from(MockAuthInvoke {
        contract: root,
        fn_name: "migrate_fleet",
        args: (hash, data).into_val(e),
        sub_invokes: &[],
    });
    let expiration = e.ledger().sequence() + 10;
    let preimage =
        xdr::HashIdPreimage::SorobanAuthorization(xdr::HashIdPreimageSorobanAuthorization {
            network_id: xdr::Hash(e.ledger().network_id().to_array()),
            nonce,
            signature_expiration_ledger: expiration,
            invocation: invocation.clone(),
        });
    let digest = e.crypto().sha256(&Bytes::from_slice(
        e,
        &preimage.to_xdr(Limits::none()).unwrap(),
    ));
    let pk = BytesN::from_array(e, &key.verifying_key().to_bytes());
    let sig = BytesN::from_array(e, &key.sign(&digest.to_array()).to_bytes());
    let mut fields = soroban_sdk::Map::<soroban_sdk::Symbol, Bytes>::new(e);
    fields.set(soroban_sdk::Symbol::new(e, "public_key"), pk.clone().into());
    fields.set(soroban_sdk::Symbol::new(e, "signature"), sig.into());
    xdr::SorobanAuthorizationEntry {
        root_invocation: invocation,
        credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
            address: Address::from_payload(e, AddressPayload::AccountIdPublicKeyEd25519(pk)).into(),
            nonce,
            signature_expiration_ledger: expiration,
            signature: soroban_sdk::vec![e, fields].try_into().unwrap(),
        }),
    }
}

#[test]
fn invalid_councils_cannot_create_a_fleet() {
    let code = wasm("fleet-prior");
    for (duplicate, count) in [(true, 2), (false, 0), (false, 9)] {
        let f = test::fixture(0);
        let e = &f.e;
        let usdc = Address::from_str(e, test_assets::USDC);
        let second = if duplicate {
            f.payer.clone()
        } else {
            account(e, &SigningKey::from_bytes(&[32; 32]))
        };
        let admin = FleetAdmin::Council(f.payer.clone(), second, count);
        // The SDK's register helper panics on a rejected WASM constructor.
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            e.register(code.as_slice(), (&f.asset, &usdc, Some(admin)))
        }));
        assert!(result.is_err());
    }
}

#[test]
fn frozen_checkout_cannot_opt_in() {
    let f = test::fixture(0);
    let e = &f.e;
    let code = wasm("fleet-prior");
    let usdc = Address::from_str(e, test_assets::USDC);
    let id = e.register(code.as_slice(), (&f.asset, &usdc, None::<FleetAdmin>));
    let client = CheckoutClient::new(e, &id);
    e.mock_all_auths();
    let hash = e
        .deployer()
        .upload_contract_wasm(wasm("fleet-next").as_slice());
    assert_eq!(
        client.try_migrate_fleet(&hash, &Bytes::new(e)),
        Err(Ok(Error::UpgradeUnauthorized))
    );
    assert_eq!(
        client.try_advance_schema(&4, &hash),
        Err(Ok(Error::UpgradeUnauthorized))
    );
    assert_eq!(client.schema_version(), 4);
}

#[test]
fn governed_upgrade_preserves_history_and_rolls_back() {
    let f = test::fixture(0);
    let e = &f.e;
    let keys = [
        SigningKey::from_bytes(&[31; 32]),
        SigningKey::from_bytes(&[32; 32]),
    ];
    let [a, b] = keys.each_ref().map(|k| account(e, k));
    let admin = FleetAdmin::Council(a.clone(), b, 2);
    let prior = wasm("fleet-prior");
    let old = e.deployer().upload_contract_wasm(prior.as_slice());
    let target = e
        .deployer()
        .upload_contract_wasm(wasm("fleet-next").as_slice());
    let usdc = Address::from_str(e, test_assets::USDC);
    let root = e.register(prior.as_slice(), (&f.asset, &usdc, Some(admin)));
    let client = CheckoutClient::new(e, &root);
    let mut members = client.fleet_members();
    assert_eq!(members.len(), 2);
    members.push_front(root.clone());
    let mut data = Bytes::from_slice(e, &4u32.to_be_bytes());
    data.append(old.as_bytes());
    let approvals = keys
        .each_ref()
        .map(|key| approval(key, 1, &root, &target, &data));

    f.fund(1_000_000_000);
    e.mock_all_auths();
    let mut history = std::vec::Vec::new();
    for (i, id) in members.iter().enumerate() {
        let c = CheckoutClient::new(e, &id);
        let (sk, raw) = test_pq::mldsa_keypair(i as u8 + 1);
        let pk = BytesN::from_array(e, &raw);
        let kid = pq_registry::key_id(e, &pk);
        let msg = e.as_contract(&id, || pq_registry::pop_message(e, &a, &kid).unwrap());
        let sig = test_pq::mldsa_sign(&sk, &msg.to_array(), pq_registry::CTX_PQ_KEY_POP);
        assert_eq!(
            c.register_pq_key(&a, &pk, &BytesN::from_array(e, &sig)),
            kid
        );
        let items = e.as_contract(&id, || {
            Vec::from_iter(
                e,
                f.items
                    .iter()
                    .enumerate()
                    .map(|(slot, item)| multitrack::sign(e, &f.asset, item, slot as u8)),
            )
        });
        let digest = c.checkout(&f.payer, &f.oid, &items);
        history.push((
            id,
            items,
            Marker {
                digest,
                ledger: e.ledger().sequence(),
            },
            kid,
            pk,
        ));
    }
    let check = |version, hash: &BytesN<32>| {
        for (id, items, marker, kid, pk) in &history {
            let c = CheckoutClient::new(e, id);
            assert_eq!(c.schema_version(), version);
            assert_eq!(id.executable(), Some(Executable::Wasm(hash.clone())));
            assert_eq!(c.settled(&f.payer, &f.oid).as_ref(), Some(marker));
            assert_eq!(c.get_pq_key(&a, kid).as_ref(), Some(pk));
            e.mock_all_auths();
            assert_eq!(
                c.try_checkout(&f.payer, &f.oid, items),
                Err(Ok(Error::AlreadySettled))
            );
        }
    };
    check(4, &old);
    let reject = |auth: &[xdr::SorobanAuthorizationEntry], payload: &Bytes| {
        let before = e.to_ledger_snapshot();
        e.set_auths(auth);
        assert!(client.try_migrate_fleet(&target, payload).is_err());
        assert_eq!(before, e.to_ledger_snapshot());
    };
    reject(&[], &data);
    reject(&approvals[..1], &data);
    reject(&approvals[1..], &data);
    let same_code = keys
        .each_ref()
        .map(|key| approval(key, 8, &root, &old, &data));
    e.set_auths(&same_code);
    assert_eq!(
        client.try_migrate_fleet(&old, &data),
        Err(Ok(Error::MigrationInvariantFailed))
    );
    let roster = client.fleet_members();
    e.as_contract(&root, || {
        e.storage()
            .instance()
            .set(&Key::FleetMembers, &roster.slice(0..1))
    });
    reject(&approvals, &data);
    e.as_contract(&root, || {
        e.storage().instance().set(&Key::FleetMembers, &roster)
    });
    let wrong = Bytes::from_slice(e, &[0; 36]);
    reject(
        &keys
            .each_ref()
            .map(|key| approval(key, 2, &root, &target, &wrong)),
        &wrong,
    );
    let last = members.last().unwrap();
    e.set_auths(&[]);
    assert!(
        CheckoutClient::new(e, &last)
            .try_advance_schema(&4, &old)
            .is_err()
    );
    // A stale last member fails after the root and earlier schemas changed.
    let set_version = |v: u32| {
        e.as_contract(&last, || {
            e.storage().instance().set(&Key::SchemaVersion, &v)
        })
    };
    set_version(5);
    reject(&approvals, &data);
    set_version(4);
    let missing = BytesN::from_array(e, &[0xff; 32]);
    let before_missing = e.to_ledger_snapshot();
    e.set_auths(
        &keys
            .each_ref()
            .map(|key| approval(key, 3, &root, &missing, &data)),
    );
    assert!(client.try_migrate_fleet(&missing, &data).is_err());
    assert_eq!(before_missing, e.to_ledger_snapshot());
    check(4, &old);

    let before = e.to_ledger_snapshot();
    e.set_auths(&approvals);
    assert_eq!(client.migrate_fleet(&target, &data), 5);
    let after = e.to_ledger_snapshot();
    check(5, &target);
    reject(&approvals, &data);
    assert_ne!(before, after);
    // A deliberate rollback needs a new quorum and advances the schema again.
    let mut rollback = Bytes::from_slice(e, &5u32.to_be_bytes());
    rollback.append(target.as_bytes());
    e.set_auths(
        &keys
            .each_ref()
            .map(|key| approval(key, 4, &root, &old, &rollback)),
    );
    assert_eq!(client.migrate_fleet(&old, &rollback), 6);
    check(6, &old);
    // Even after restoring the old code, a fresh signature over stale schema
    // data cannot repeat the old transition.
    reject(
        &keys
            .each_ref()
            .map(|key| approval(key, 5, &root, &target, &data)),
        &data,
    );
    if let Some(path) = std::env::var_os("FLEET_SNAPSHOT_DIR") {
        let dir = std::path::PathBuf::from(path);
        before.write_file(dir.join("before.json")).unwrap();
        after.write_file(dir.join("after.json")).unwrap();
    }
}
