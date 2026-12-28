use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{testutils::Address as _, token};

pub const USDC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
fn register_usdc(e: &Env, payer: &Address) -> Address {
    use soroban_sdk::{TryIntoVal, xdr::*};
    use std::rc::Rc;
    let issuer: AccountId = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
        .parse()
        .unwrap();
    let credit = AlphaNum4 {
        asset_code: AssetCode4(*b"USDC"),
        issuer: issuer.clone(),
    };
    let account_id: AccountId = payer.to_string().to_string().parse().unwrap();
    let asset = TrustLineAsset::CreditAlphanum4(credit.clone());
    let add = |key, data| {
        e.host()
            .add_ledger_entry(
                &Rc::new(key),
                &Rc::new(LedgerEntry {
                    data,
                    ..Default::default()
                }),
                None,
            )
            .unwrap()
    };
    add(
        LedgerKey::Account(LedgerKeyAccount {
            account_id: issuer.clone(),
        }),
        LedgerEntryData::Account(AccountEntry {
            account_id: issuer,
            ..Default::default()
        }),
    );
    add(
        LedgerKey::Trustline(LedgerKeyTrustLine {
            account_id: account_id.clone(),
            asset: asset.clone(),
        }),
        LedgerEntryData::Trustline(TrustLineEntry {
            account_id,
            asset,
            limit: i64::MAX,
            flags: 1,
            ..Default::default()
        }),
    );
    let address: Address = e
        .host()
        .invoke_function(HostFunction::CreateContract(CreateContractArgs {
            contract_id_preimage: ContractIdPreimage::Asset(Asset::CreditAlphanum4(credit)),
            executable: ContractExecutable::StellarAsset,
        }))
        .unwrap()
        .try_into_val(e)
        .unwrap();
    assert_eq!(address, Address::from_str(e, USDC));
    address
}

pub(super) fn grant(
    f: &test::Fixture,
    asset: &Address,
    slot: u32,
    to: &Address,
    payee_mux_id: Option<u64>,
) -> StandingItemV4 {
    let e = &f.e;
    let sk = SigningKey::from_bytes(&[42; 32]);
    let mut x = StandingItemV4 {
        slot,
        musician: BytesN::from_array(e, sk.verifying_key().as_bytes()),
        payee: to.clone(),
        payee_mux_id,
        source: BytesN::from_array(e, &[slot as u8; 32]),
        min_price: 10,
        price: 10,
        allowed_flags: 1,
        granted_flags: 1,
        use_code: 1,
        valid_from: 0,
        valid_until: 100,
        terms: f.oid.clone(),
        agreement_digest: f.oid.clone(),
        grant_signature: BytesN::from_array(e, &[0; 64]),
        pq_key_id: None,
        inline_pq_index: None,
        pq_sig: None,
        wallet_pq_binding_sig: None,
    };
    let digest = e.as_contract(&f.id, || hash::standing_grant_v4(e, asset, &x).unwrap());
    let message = e.as_contract(&f.id, || hash::wallet_grant(e, &digest));
    let mut message_bytes = [0u8; 32];
    message.copy_into_slice(&mut message_bytes);
    x.grant_signature = BytesN::from_array(e, &sk.sign(&message_bytes).to_bytes());
    x
}

#[test]
fn allowlist_mixed_grants_mux_and_atomic_rollback() {
    let f = test::fixture(0);
    let e = &f.e;
    use soroban_sdk::testutils::Ledger;
    e.ledger().set_network_id(
        hex::decode("cee0302d59844d32bdca915c8203dd44b33fbb7edc19051ea37abedf28ecd472")
            .unwrap()
            .try_into()
            .unwrap(),
    );
    e.mock_all_auths();
    let to = Address::generate(e);
    let asset = &register_usdc(e, &f.payer);
    let a = grant(&f, asset, 0, &to, Some(u64::MAX));
    let b = grant(&f, asset, 1, &to, Some(u64::MAX - 1));
    let routed = assets::target(e, &a).unwrap();
    assert_eq!(routed.address(), to);
    assert_eq!(routed.id(), Some(u64::MAX));
    let client = f.client();
    let pay = |sac: &Address, second: StandingItemV4| {
        client.try_checkout_v4(
            &f.payer,
            &f.oid,
            sac,
            &0,
            &soroban_sdk::vec![e, a.clone(), second],
            &Vec::new(e),
            &None,
            &None,
        )
    };
    assert_eq!(
        pay(&Address::generate(e), b.clone()),
        Err(Ok(Error::AssetNotAllowed))
    );
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            soroban_sdk::vec![e, f.asset.clone(), f.asset.clone()],
            Vec::new(e),
            None,
        )),
        Err(Error::AssetNotAllowed)
    );
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            Vec::new(e),
            Vec::new(e),
            None,
        )),
        Err(Error::AssetNotAllowed)
    );
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            soroban_sdk::vec![e, asset.clone()],
            Vec::new(e),
            None,
        )),
        Err(Error::AssetNotAllowed)
    );
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            soroban_sdk::vec![e, f.asset.clone(), asset.clone()],
            soroban_sdk::vec![e, asset.clone()],
            None,
        )),
        Err(Error::AssetNotAllowed)
    );
    let conf_tok = Address::generate(e);
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            soroban_sdk::vec![e, f.asset.clone()],
            soroban_sdk::vec![e, conf_tok.clone(), conf_tok.clone()],
            None,
        )),
        Err(Error::AssetNotAllowed)
    );
    let mut too_many = Vec::new(e);
    for _ in 0..17 {
        too_many.push_back(Address::generate(e));
    }
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            too_many.clone(),
            Vec::new(e),
            None,
        )),
        Err(Error::AssetNotAllowed)
    );
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            soroban_sdk::vec![e, f.asset.clone()],
            too_many,
            None,
        )),
        Err(Error::AssetNotAllowed)
    );
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            soroban_sdk::vec![e, f.asset.clone(), asset.clone()],
            Vec::new(e),
            Some(FleetAdmin::Governance(f.payer.clone(), f.payer.clone())),
        )),
        Err(Error::UpgradeUnauthorized)
    );
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            soroban_sdk::vec![e, f.asset.clone()],
            Vec::new(e),
            Some(FleetAdmin::Member(f.asset.clone(), 0)),
        )),
        Err(Error::UpgradeUnauthorized)
    );
    let other_acct = Address::from_payload(
        e,
        soroban_sdk::address_payload::AddressPayload::AccountIdPublicKeyEd25519(
            BytesN::from_array(e, &[7; 32]),
        ),
    );
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            soroban_sdk::vec![e, f.asset.clone(), asset.clone()],
            soroban_sdk::vec![e, conf_tok.clone()],
            Some(FleetAdmin::Governance(f.payer.clone(), other_acct.clone())),
        )),
        Ok(())
    );
    // Reject unknown settlement modes and confidential assets on plaintext mode 0.
    assert_eq!(
        client.try_checkout_v4(
            &f.payer,
            &f.oid,
            &conf_tok,
            &0,
            &soroban_sdk::vec![e, a.clone(), b.clone()],
            &Vec::new(e),
            &None,
            &None,
        ),
        Err(Ok(Error::AssetNotAllowed))
    );
    assert_eq!(
        client.try_checkout_v4(
            &f.payer,
            &f.oid,
            asset,
            &3,
            &soroban_sdk::vec![e, a.clone(), b.clone()],
            &Vec::new(e),
            &None,
            &None,
        ),
        Err(Ok(Error::InvalidItems))
    );
    // Confidential and ZK modes reject plaintext allowlisted assets.
    assert_eq!(
        client.try_checkout_v4(
            &f.payer,
            &f.oid,
            asset,
            &2,
            &soroban_sdk::vec![e, a.clone(), b.clone()],
            &Vec::new(e),
            &None,
            &None,
        ),
        Err(Ok(Error::AssetNotAllowed))
    );
    assert_eq!(
        client.try_checkout_v4(
            &f.payer,
            &f.oid,
            asset,
            &1,
            &soroban_sdk::vec![e, a.clone(), b.clone()],
            &Vec::new(e),
            &None,
            &None,
        ),
        Err(Ok(Error::AssetNotAllowed))
    );
    assert_eq!(
        client.try_checkout_v4(
            &f.payer,
            &f.oid,
            asset,
            &0,
            &soroban_sdk::vec![e, a.clone(), b.clone()],
            &Vec::new(e),
            &Some(soroban_sdk::Bytes::from_slice(e, b"x")),
            &None,
        ),
        Err(Ok(Error::InvalidItems))
    );
    assert_eq!(
        client.try_checkout_v4(
            &f.payer,
            &f.oid,
            asset,
            &0,
            &soroban_sdk::vec![e, a.clone(), b.clone()],
            &Vec::new(e),
            &None,
            &Some(soroban_sdk::Bytes::from_slice(e, b"p")),
        ),
        Err(Ok(Error::InvalidItems))
    );
    assert_eq!(
        e.as_contract(&f.id, || validate::items_v4(e, &f.payer, &Vec::new(e))),
        Err(Error::InvalidItems)
    );
    assert!(pay(asset, grant(&f, &f.asset, 1, &to, Some(u64::MAX - 1))).is_err());
    let mut changed = b.clone();
    changed.payee_mux_id = Some(0);
    assert!(pay(asset, changed).is_err());
    let sac = token::StellarAssetClient::new(e, asset);
    sac.mint(&f.payer, &10);
    assert!(pay(asset, b.clone()).is_err());
    assert_eq!(sac.balance(&to), 0);
    assert_eq!(sac.balance(&f.payer), 10);
    assert_eq!(client.settled(&f.payer, &f.oid), None);
    sac.mint(&f.payer, &10);
    assert!(pay(asset, b).is_ok());
    assert_eq!(sac.balance(&to), 20);

    // Self-owned v4 item skips the SAC transfer while settling alongside a paid routed item.
    let mut self_item = grant(&f, asset, 0, &f.payer, None);
    self_item.price = 0;
    let digest = e.as_contract(&f.id, || {
        hash::standing_grant_v4(e, asset, &self_item).unwrap()
    });
    let message = e.as_contract(&f.id, || hash::wallet_grant(e, &digest));
    let mut message_bytes = [0u8; 32];
    message.copy_into_slice(&mut message_bytes);
    self_item.grant_signature = BytesN::from_array(
        e,
        &SigningKey::from_bytes(&[42; 32])
            .sign(&message_bytes)
            .to_bytes(),
    );
    let paid_item = grant(&f, asset, 1, &to, Some(u64::MAX - 1));
    sac.mint(&f.payer, &10);
    let self_oid = BytesN::from_array(e, &[9; 32]);
    assert!(
        client
            .try_checkout_v4(
                &f.payer,
                &self_oid,
                asset,
                &0,
                &soroban_sdk::vec![e, self_item, paid_item],
                &Vec::new(e),
                &None,
                &None,
            )
            .is_ok()
    );
    // Smart-account contract payer (C-address) is always supported in unified v4 mode 0.
    let sa_payer = Address::generate(e);
    let sa_item = grant(&f, asset, 0, &to, Some(u64::MAX));
    sac.mint(&sa_payer, &10);
    let sa_oid = BytesN::from_array(e, &[10; 32]);
    assert!(
        client
            .try_checkout_v4(
                &sa_payer,
                &sa_oid,
                asset,
                &0,
                &soroban_sdk::vec![e, sa_item],
                &Vec::new(e),
                &None,
                &None,
            )
            .is_ok()
    );
    assert_eq!(sac.balance(&sa_payer), 0);
    assert_eq!(sac.balance(&to), 40);

    // Unified v4 constructor accepts non-Testnet network IDs (no hardcoded Testnet check).
    e.ledger().set_network_id(
        hex::decode("7ac33997544e3175d266bd022439b22cdb16508c01163f26e5cb2a3e1045a979")
            .unwrap()
            .try_into()
            .unwrap(),
    );
    let mainnet_id = e.register(
        Checkout,
        (
            &f.asset,
            &soroban_sdk::vec![e, f.asset.clone()],
            &soroban_sdk::vec![e, conf_tok],
            Some(FleetAdmin::Governance(f.payer.clone(), other_acct)),
        ),
    );
    assert_eq!(CheckoutClient::new(e, &mainnet_id).schema_version(), 4);
}

#[test]
fn validate_assets_accepts_max_and_rejects_over_limit_even_with_native() {
    let f = test::fixture(0);
    let e = &f.e;
    let mut allowed = soroban_sdk::vec![e, f.asset.clone()];
    for _ in 1..16 {
        allowed.push_back(Address::generate(e));
    }
    let mut conf = Vec::new(e);
    for _ in 0..16 {
        conf.push_back(Address::generate(e));
    }
    let empty = Vec::new(e);
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            allowed.clone(),
            empty.clone(),
            None,
        )),
        Ok(())
    );
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            soroban_sdk::vec![e, f.asset.clone()],
            conf,
            None,
        )),
        Ok(())
    );
    // Keep f.asset inside allowed_assets so rejection comes strictly from the MAX_ASSETS bound.
    allowed.push_back(Address::generate(e));
    assert_eq!(allowed.len(), 17);
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            allowed.clone(),
            empty.clone(),
            None,
        )),
        Err(Error::AssetNotAllowed)
    );
    allowed.push_back(Address::generate(e));
    assert_eq!(allowed.len(), 18);
    assert_eq!(
        e.as_contract(&f.id, || Checkout::__constructor(
            e.clone(),
            f.asset.clone(),
            allowed,
            empty,
            None,
        )),
        Err(Error::AssetNotAllowed)
    );
}
