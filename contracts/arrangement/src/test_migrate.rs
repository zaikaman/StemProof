use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{
    Bytes, Executable, IntoVal,
    address_payload::AddressPayload,
    testutils::MockAuthInvoke,
    xdr::{self, Limits, WriteXdr},
};
use std::{fs, rc::Rc};

fn with_custom_section(wasm: &[u8], name: &str, payload: &[u8]) -> std::vec::Vec<u8> {
    fn leb128(mut n: usize, out: &mut std::vec::Vec<u8>) {
        loop {
            let mut b = (n & 0x7f) as u8;
            n >>= 7;
            if n != 0 {
                b |= 0x80;
            }
            out.push(b);
            if n == 0 {
                break;
            }
        }
    }
    let mut body = std::vec::Vec::new();
    leb128(name.len(), &mut body);
    body.extend_from_slice(name.as_bytes());
    body.extend_from_slice(payload);
    let mut out = wasm.to_vec();
    out.push(0);
    leb128(body.len(), &mut out);
    out.extend_from_slice(&body);
    out
}

fn resolve_stellar_cli() -> std::path::PathBuf {
    fn major_version(path: &std::path::Path) -> Option<u32> {
        let out = std::process::Command::new(path)
            .arg("--version")
            .output()
            .ok()?;
        if !out.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let ver = text.lines().next()?.split_whitespace().nth(1)?;
        ver.split('.').next()?.parse().ok()
    }

    let mut candidates = std::vec::Vec::<std::path::PathBuf>::new();
    if let Some(explicit) = std::env::var_os("STELLAR_CLI") {
        candidates.push(explicit.into());
    }
    if let Some(local_app_data) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(
            std::path::PathBuf::from(local_app_data)
                .join("StemProof")
                .join("tools")
                .join("bin")
                .join("stellar.exe"),
        );
    }
    candidates.push(std::path::PathBuf::from("stellar"));

    let mut checked = std::vec::Vec::new();
    for candidate in candidates {
        match major_version(&candidate) {
            Some(major) if major >= 30 => return candidate,
            Some(major) => checked.push(format!("{} (v{major})", candidate.display())),
            None => checked.push(format!("{} (unavailable)", candidate.display())),
        }
    }
    panic!(
        "Stellar CLI 30+ is required (set STELLAR_CLI or install under %LOCALAPPDATA%\\StemProof\\tools\\bin\\stellar.exe); checked: {}",
        checked.join(", ")
    );
}

fn wasm(dir: &str) -> &'static std::vec::Vec<u8> {
    use std::sync::OnceLock;
    static PRIOR: OnceLock<std::vec::Vec<u8>> = OnceLock::new();
    static NEXT: OnceLock<std::vec::Vec<u8>> = OnceLock::new();
    match dir {
        "fleet-prior" => PRIOR.get_or_init(|| {
            // The operator rehearsal supplies hash-checked, optimized artifacts.
            // Native and mutation tests must exercise their own checkout's source.
            let path = if std::env::var_os("FLEET_SNAPSHOT_DIR").is_some() {
                format!("../../target/{dir}")
            } else {
                let out = format!("../../target/{dir}/source");
                let mut cmd = std::process::Command::new(resolve_stellar_cli());
                for (key, _) in std::env::vars_os() {
                    let s = key.to_string_lossy();
                    if s.starts_with("CARGO_LLVM_COV")
                        || s.starts_with("__CARGO_LLVM_COV")
                        || matches!(
                            s.as_ref(),
                            "RUSTC_WRAPPER"
                                | "RUSTFLAGS"
                                | "CARGO_ENCODED_RUSTFLAGS"
                                | "CARGO_BUILD_RUSTFLAGS"
                                | "LLVM_PROFILE_FILE"
                        )
                    {
                        cmd.env_remove(key);
                    }
                }
                let status = cmd
                    .env("CARGO_TARGET_DIR", "../../target/fleet/source")
                    .env("CARGO_NET_OFFLINE", "true")
                    .args([
                        "contract",
                        "build",
                        "--locked",
                        "--out-dir",
                        &out,
                        "--features",
                        if cfg!(feature = "plonk") {
                            "plonk"
                        } else {
                            "v4"
                        },
                    ])
                    .status()
                    .expect("install Stellar CLI 30.0.1 on PATH");
                assert!(status.success());
                out
            };
            fs::read(format!("{path}/stemproof_arrangement_checkout.wasm")).unwrap()
        }),
        "fleet-next" => NEXT.get_or_init(|| {
            if std::env::var_os("FLEET_SNAPSHOT_DIR").is_some() {
                fs::read(format!(
                    "../../target/{dir}/stemproof_arrangement_checkout.wasm"
                ))
                .unwrap()
            } else {
                with_custom_section(wasm("fleet-prior"), "stemproof_upgrade_rev", b"v4-next")
            }
        }),
        _ => unreachable!(),
    }
}

pub(super) fn account(e: &Env, key: &SigningKey) -> Address {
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
pub(super) fn approval_fn(
    key: &SigningKey,
    nonce: i64,
    root: &Address,
    fn_name: &str,
    args: soroban_sdk::Vec<soroban_sdk::Val>,
) -> xdr::SorobanAuthorizationEntry {
    let e = root.env();
    let invocation = xdr::SorobanAuthorizedInvocation::from(MockAuthInvoke {
        contract: root,
        fn_name,
        args,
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

fn approval(
    key: &SigningKey,
    nonce: i64,
    root: &Address,
    hash: &BytesN<32>,
    data: &Bytes,
) -> xdr::SorobanAuthorizationEntry {
    approval_fn(
        key,
        nonce,
        root,
        "migrate_fleet",
        (hash, data).into_val(root.env()),
    )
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
            e.register(
                code.as_slice(),
                (
                    &f.asset,
                    &soroban_sdk::vec![e, f.asset.clone(), usdc],
                    &Vec::<Address>::new(e),
                    Some(admin),
                ),
            )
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
    let id = e.register(
        code.as_slice(),
        (
            &f.asset,
            &soroban_sdk::vec![e, f.asset.clone(), usdc],
            &Vec::<Address>::new(e),
            None::<FleetAdmin>,
        ),
    );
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
    let vk = Bytes::from_slice(e, verifying_key());
    assert_eq!(client.try_register_zk_vk(&vk), Err(Ok(Error::Unauthorized)));
    assert_eq!(client.schema_version(), 4);
}

#[test]
fn governed_single_contract_upgrade_preserves_all_v4_state() {
    let f = test::fixture(0);
    let e = &f.e;
    let keys = [
        SigningKey::from_bytes(&[41; 32]),
        SigningKey::from_bytes(&[42; 32]),
    ];
    let [a, b] = keys.each_ref().map(|k| account(e, k));
    let prior = wasm("fleet-prior");
    let old = e.deployer().upload_contract_wasm(prior.as_slice());
    let target = e
        .deployer()
        .upload_contract_wasm(wasm("fleet-next").as_slice());
    let usdc = Address::from_str(e, test_assets::USDC);
    let root = e.register(
        prior.as_slice(),
        (
            &f.asset,
            &soroban_sdk::vec![e, f.asset.clone(), usdc],
            &Vec::<Address>::new(e),
            Some(FleetAdmin::Governance(a.clone(), b)),
        ),
    );
    let client = CheckoutClient::new(e, &root);
    assert!(client.fleet_members().is_empty());
    let mut data = Bytes::from_slice(e, &4u32.to_be_bytes());
    data.append(old.as_bytes());
    let approvals = keys
        .each_ref()
        .map(|key| approval(key, 1, &root, &target, &data));

    f.fund(60_000_000);
    e.mock_all_auths();
    let vk = Bytes::from_slice(e, verifying_key());
    let vk_id = client.register_zk_vk(&vk);
    let (sk, raw) = test_pq::mldsa_keypair(9);
    let pk = BytesN::from_array(e, &raw);
    let kid = pq_registry::key_id(e, &pk);
    let msg = e.as_contract(&root, || pq_registry::pop_message(e, &a, &kid).unwrap());
    let sig = test_pq::mldsa_sign(&sk, &msg.to_array(), pq_registry::CTX_PQ_KEY_POP);
    assert_eq!(
        client.register_pq_key(&a, &pk, &BytesN::from_array(e, &sig)),
        kid
    );
    let items = e.as_contract(&root, || {
        Vec::from_iter(
            e,
            f.items
                .iter()
                .enumerate()
                .map(|(slot, item)| multitrack::sign(e, &f.asset, item, slot as u8)),
        )
    });
    let digest = client.checkout(&f.payer, &f.oid, &items);
    let marker = Marker {
        digest,
        ledger: e.ledger().sequence(),
    };

    // Tampered non-empty FleetMembers on a Governance instance aborts atomically.
    e.as_contract(&root, || {
        e.storage()
            .instance()
            .set(&Key::FleetMembers, &soroban_sdk::vec![e, root.clone()])
    });
    e.set_auths(&approvals);
    assert_eq!(
        client.try_migrate_fleet(&target, &data),
        Err(Ok(Error::MigrationInvariantFailed))
    );
    e.as_contract(&root, || e.storage().instance().remove(&Key::FleetMembers));

    // 1-of-2 approval fails with zero state change.
    e.set_auths(&approvals[..1]);
    assert!(client.try_migrate_fleet(&target, &data).is_err());
    assert_eq!(client.schema_version(), 4);

    // 2-of-2 approval upgrades the single catalog contract in place.
    e.set_auths(&approvals);
    assert_eq!(client.migrate_fleet(&target, &data), 5);
    assert_eq!(client.schema_version(), 5);
    assert_eq!(root.executable(), Some(Executable::Wasm(target.clone())));
    assert_eq!(client.settled(&f.payer, &f.oid), Some(marker));
    assert_eq!(client.get_pq_key(&a, &kid), Some(pk));
    assert_eq!(
        e.as_contract(&root, || e
            .storage()
            .persistent()
            .get::<_, Bytes>(&Key::ZkVk(vk_id))),
        Some(vk)
    );
    e.mock_all_auths();
    assert_eq!(
        client.try_checkout(&f.payer, &f.oid, &items),
        Err(Ok(Error::AlreadySettled))
    );

    // Governed rollback increments schema 5 -> 6.
    let mut rollback = Bytes::from_slice(e, &5u32.to_be_bytes());
    rollback.append(target.as_bytes());
    e.set_auths(
        &keys
            .each_ref()
            .map(|key| approval(key, 2, &root, &old, &rollback)),
    );
    assert_eq!(client.migrate_fleet(&old, &rollback), 6);
    assert_eq!(client.schema_version(), 6);
    assert_eq!(root.executable(), Some(Executable::Wasm(old)));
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
    let root = e.register(
        prior.as_slice(),
        (
            &f.asset,
            &soroban_sdk::vec![e, f.asset.clone(), usdc],
            &Vec::<Address>::new(e),
            Some(admin),
        ),
    );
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
    let vk = Bytes::from_slice(e, verifying_key());
    let vk_id = client.register_zk_vk(&vk);
    let mut history = std::vec::Vec::new();
    for (i, id) in members.iter().enumerate() {
        let c = CheckoutClient::new(e, &id);
        assert_eq!(
            e.as_contract(&id, || e
                .storage()
                .persistent()
                .get::<_, Bytes>(&Key::ZkVk(vk_id.clone()))),
            Some(vk.clone())
        );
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
            assert_eq!(
                e.as_contract(id, || e
                    .storage()
                    .persistent()
                    .get::<_, Bytes>(&Key::ZkVk(vk_id.clone()))),
                Some(vk.clone())
            );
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
    e.mock_all_auths();
    assert_eq!(
        client.try_register_zk_vk(&vk),
        Err(Ok(Error::MigrationInvariantFailed))
    );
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
    assert!(
        CheckoutClient::new(e, &last)
            .try_migrate_fleet(&target, &data)
            .is_err()
    );
    assert!(
        CheckoutClient::new(e, &last)
            .try_register_zk_vk(&vk)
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

#[soroban_sdk::contract]
struct BadMember;
#[soroban_sdk::contractimpl]
impl BadMember {
    pub fn advance_schema(_e: Env, _expected: u32, _target: BytesN<32>) -> u32 {
        0
    }
    pub fn register_zk_vk(e: Env, _vk: Bytes) -> BytesN<32> {
        BytesN::from_array(&e, &[0u8; 32])
    }
}

#[test]
fn native_governance_and_fleet_paths_match_wasm_contract() {
    let set_wasm_exec = |e: &Env, addr: &Address, hash: &BytesN<32>| {
        let cid = xdr::ContractId(xdr::Hash(hash::contract_id(addr).unwrap().to_array()));
        let key = xdr::LedgerKey::ContractData(xdr::LedgerKeyContractData {
            contract: xdr::ScAddress::Contract(cid.clone()),
            key: xdr::ScVal::LedgerKeyContractInstance,
            durability: xdr::ContractDataDurability::Persistent,
        });
        let entry = xdr::LedgerEntry {
            data: xdr::LedgerEntryData::ContractData(xdr::ContractDataEntry {
                ext: xdr::ExtensionPoint::V0,
                contract: xdr::ScAddress::Contract(cid),
                key: xdr::ScVal::LedgerKeyContractInstance,
                durability: xdr::ContractDataDurability::Persistent,
                val: xdr::ScVal::ContractInstance(xdr::ScContractInstance {
                    executable: xdr::ContractExecutable::Wasm(xdr::Hash(hash.to_array())),
                    storage: None,
                }),
            }),
            ..Default::default()
        };
        e.host()
            .add_ledger_entry(
                &Rc::new(key),
                &Rc::new(entry),
                Some(e.ledger().sequence() + 10_000),
            )
            .unwrap();
    };

    let f = test::fixture(0);
    let e = &f.e;
    e.mock_all_auths();
    let old = e
        .deployer()
        .upload_contract_wasm(wasm("fleet-prior").as_slice());
    let target = e
        .deployer()
        .upload_contract_wasm(wasm("fleet-next").as_slice());
    let usdc = Address::from_str(e, test_assets::USDC);
    let allowed = soroban_sdk::vec![e, f.asset.clone(), usdc];
    let empty = Vec::<Address>::new(e);
    let a = account(e, &SigningKey::from_bytes(&[51; 32]));
    let b = account(e, &SigningKey::from_bytes(&[52; 32]));
    let vk = Bytes::from_slice(e, verifying_key());

    // Frozen instance: missing SchemaVersion / UpgradeUnauthorized paths.
    let frozen = e.register(Checkout, (&f.asset, &allowed, &empty, None::<FleetAdmin>));
    e.as_contract(&frozen, || {
        assert_eq!(Checkout::schema_version(e.clone()), Ok(4));
        assert!(Checkout::fleet_members(e.clone()).is_empty());
        assert_eq!(
            Checkout::advance_schema(e.clone(), 4, old.clone()),
            Err(Error::UpgradeUnauthorized)
        );
        assert_eq!(
            Checkout::migrate_fleet(e.clone(), target.clone(), Bytes::new(e)),
            Err(Error::UpgradeUnauthorized)
        );
        e.storage().instance().remove(&Key::SchemaVersion);
        assert_eq!(
            Checkout::schema_version(e.clone()),
            Err(Error::MigrationInvariantFailed)
        );
    });

    // Non-WASM Governance instance: advance_schema denies non-Member, and
    // StellarAsset executable fails current_hash() with MigrationInvariantFailed.
    let non_wasm = e.register(
        Checkout,
        (
            &f.asset,
            &allowed,
            &empty,
            Some(FleetAdmin::Governance(a.clone(), b.clone())),
        ),
    );
    assert_eq!(
        e.as_contract(&non_wasm, || Checkout::advance_schema(
            e.clone(),
            4,
            old.clone()
        )),
        Err(Error::UpgradeUnauthorized)
    );
    let non_wasm_cid = xdr::ContractId(xdr::Hash(hash::contract_id(&non_wasm).unwrap().to_array()));
    let non_wasm_key = xdr::LedgerKey::ContractData(xdr::LedgerKeyContractData {
        contract: xdr::ScAddress::Contract(non_wasm_cid.clone()),
        key: xdr::ScVal::LedgerKeyContractInstance,
        durability: xdr::ContractDataDurability::Persistent,
    });
    let non_wasm_entry = xdr::LedgerEntry {
        data: xdr::LedgerEntryData::ContractData(xdr::ContractDataEntry {
            ext: xdr::ExtensionPoint::V0,
            contract: xdr::ScAddress::Contract(non_wasm_cid),
            key: xdr::ScVal::LedgerKeyContractInstance,
            durability: xdr::ContractDataDurability::Persistent,
            val: xdr::ScVal::ContractInstance(xdr::ScContractInstance {
                executable: xdr::ContractExecutable::StellarAsset,
                storage: Some(
                    std::vec![xdr::ScMapEntry {
                        key: xdr::ScVal::Vec(Some(
                            std::vec![xdr::ScVal::Symbol("FleetAdmin".try_into().unwrap())]
                                .try_into()
                                .unwrap(),
                        )),
                        val: (&FleetAdmin::Governance(a.clone(), b.clone()))
                            .try_into()
                            .unwrap(),
                    }]
                    .try_into()
                    .unwrap(),
                ),
            }),
        }),
        ..Default::default()
    };
    e.host()
        .add_ledger_entry(
            &Rc::new(non_wasm_key),
            &Rc::new(non_wasm_entry),
            Some(e.ledger().sequence() + 10_000),
        )
        .unwrap();
    assert_eq!(
        e.as_contract(&non_wasm, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            Bytes::new(e)
        )),
        Err(Error::MigrationInvariantFailed)
    );

    // Council validation errors (duplicate signer, count 0, count 9).
    for (second, count) in [(a.clone(), 2), (b.clone(), 0), (b.clone(), 9)] {
        assert_eq!(
            e.as_contract(&frozen, || Checkout::__constructor(
                e.clone(),
                f.asset.clone(),
                allowed.clone(),
                empty.clone(),
                Some(FleetAdmin::Council(a.clone(), second, count)),
            )),
            Err(Error::UpgradeUnauthorized)
        );
    }

    // Native Council root backed by uploaded prior WASM exercises full initialize,
    // register_zk_vk propagation, advance_schema, upgrade, and mismatch guards.
    let root = <Address as soroban_sdk::testutils::Address>::generate(e);
    set_wasm_exec(e, &root, &old);
    let mut data = Bytes::from_slice(e, &4u32.to_be_bytes());
    data.append(old.as_bytes());
    e.as_contract(&root, || {
        assert_eq!(
            Checkout::__constructor(
                e.clone(),
                f.asset.clone(),
                allowed.clone(),
                empty.clone(),
                Some(FleetAdmin::Council(a.clone(), b.clone(), 1)),
            ),
            Ok(())
        );
    });
    let vk_id = e.as_contract(&root, || {
        Checkout::register_zk_vk(e.clone(), vk.clone()).unwrap()
    });
    let fleet = e.as_contract(&root, || Checkout::fleet_members(e.clone()));
    assert_eq!(fleet.len(), 1);
    // Same target, bad data, wrong fleet count, and wrong executable ref fail.
    assert_eq!(
        e.as_contract(&root, || Checkout::migrate_fleet(
            e.clone(),
            old.clone(),
            data.clone()
        )),
        Err(Error::MigrationInvariantFailed)
    );
    assert_eq!(
        e.as_contract(&root, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            Bytes::new(e)
        )),
        Err(Error::MigrationInvariantFailed)
    );
    e.as_contract(&root, || {
        e.storage()
            .instance()
            .set(&Key::FleetMembers, &Vec::<Address>::new(e));
    });
    assert_eq!(
        e.as_contract(&root, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            data.clone()
        )),
        Err(Error::MigrationInvariantFailed)
    );
    assert_eq!(
        e.as_contract(&root, || Checkout::register_zk_vk(e.clone(), vk.clone())),
        Err(Error::MigrationInvariantFailed)
    );
    let bad = e.register(BadMember, ());
    e.as_contract(&root, || {
        e.storage()
            .instance()
            .set(&Key::FleetMembers, &soroban_sdk::vec![e, bad]);
    });
    assert_eq!(
        e.as_contract(&root, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            data.clone()
        )),
        Err(Error::MigrationInvariantFailed)
    );
    assert_eq!(
        e.as_contract(&root, || Checkout::register_zk_vk(e.clone(), vk.clone())),
        Err(Error::MigrationInvariantFailed)
    );
    // Restore real member and verify version mismatch / bump overflow guards.
    e.as_contract(&root, || {
        e.storage().instance().set(&Key::FleetMembers, &fleet);
        e.storage().instance().set(&Key::SchemaVersion, &5u32);
    });
    assert_eq!(
        e.as_contract(&root, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            data.clone()
        )),
        Err(Error::MigrationInvariantFailed)
    );
    let mut max_data = Bytes::from_slice(e, &u32::MAX.to_be_bytes());
    max_data.append(old.as_bytes());
    e.as_contract(&root, || {
        e.storage().instance().set(&Key::SchemaVersion, &u32::MAX);
    });
    assert_eq!(
        e.as_contract(&root, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            max_data
        )),
        Err(Error::MigrationInvariantFailed)
    );
    e.as_contract(&root, || {
        e.storage().instance().set(&Key::SchemaVersion, &4u32);
    });
    assert_eq!(
        e.as_contract(&root, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            data.clone()
        )),
        Ok(5)
    );
    assert_eq!(root.executable(), Some(Executable::Wasm(target.clone())));
    assert_eq!(
        e.as_contract(&fleet.get_unchecked(0), || e
            .storage()
            .persistent()
            .get::<_, Bytes>(&Key::ZkVk(vk_id))),
        Some(vk.clone())
    );

    // Direct Member checks: wrong hash, matching hash, and denied migrate_fleet.
    let mut m_salt = [0u8; 32];
    m_salt[..4].copy_from_slice(&1u32.to_be_bytes());
    let derived = e
        .deployer()
        .with_address(root.clone(), m_salt)
        .deployed_address();
    set_wasm_exec(e, &derived, &old);
    e.as_contract(&derived, || {
        assert_eq!(
            Checkout::__constructor(
                e.clone(),
                f.asset.clone(),
                allowed.clone(),
                empty.clone(),
                Some(FleetAdmin::Member(root.clone(), 1)),
            ),
            Ok(())
        );
    });
    assert_eq!(
        e.as_contract(&derived, || Checkout::advance_schema(
            e.clone(),
            4,
            target.clone()
        )),
        Err(Error::MigrationInvariantFailed)
    );
    assert_eq!(
        e.as_contract(&derived, || Checkout::advance_schema(
            e.clone(),
            4,
            old.clone()
        )),
        Ok(5)
    );
    assert_eq!(
        e.as_contract(&derived, || Checkout::advance_schema(
            e.clone(),
            4,
            old.clone()
        )),
        Err(Error::MigrationInvariantFailed)
    );
    assert_eq!(
        e.as_contract(&derived, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            data.clone()
        )),
        Err(Error::UpgradeUnauthorized)
    );
    assert!(
        e.as_contract(&derived, || Checkout::register_zk_vk(e.clone(), vk))
            .is_ok()
    );
    // Non-matching member address is rejected.
    let m2 = <Address as soroban_sdk::testutils::Address>::generate(e);
    set_wasm_exec(e, &m2, &old);
    e.as_contract(&m2, || {
        assert_eq!(
            Checkout::__constructor(
                e.clone(),
                f.asset.clone(),
                allowed.clone(),
                empty.clone(),
                Some(FleetAdmin::Member(root, 1)),
            ),
            Err(Error::UpgradeUnauthorized)
        );
    });

    // Native Governance upgrade covers single-contract update and tampered roster.
    let gov = <Address as soroban_sdk::testutils::Address>::generate(e);
    set_wasm_exec(e, &gov, &old);
    e.as_contract(&gov, || {
        assert_eq!(
            Checkout::__constructor(
                e.clone(),
                f.asset.clone(),
                allowed,
                empty,
                Some(FleetAdmin::Governance(a, b)),
            ),
            Ok(())
        );
        e.storage()
            .instance()
            .set(&Key::FleetMembers, &soroban_sdk::vec![e, gov.clone()]);
    });
    assert_eq!(
        e.as_contract(&gov, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            data.clone()
        )),
        Err(Error::MigrationInvariantFailed)
    );
    e.as_contract(&gov, || {
        e.storage().instance().remove(&Key::FleetMembers);
    });
    assert_eq!(
        e.as_contract(&gov, || Checkout::migrate_fleet(
            e.clone(),
            target.clone(),
            data
        )),
        Ok(5)
    );
    assert_eq!(gov.executable(), Some(Executable::Wasm(target)));
}

fn verifying_key() -> &'static [u8] {
    if cfg!(feature = "plonk") {
        include_bytes!("../../../circuits/private-terms/plonk/vk.bin")
    } else {
        include_bytes!("../../../circuits/private-terms/vk.bin")
    }
}
