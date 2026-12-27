#![cfg_attr(target_family = "wasm", no_std)]
#![allow(clippy::too_many_arguments)]
use soroban_sdk::{Address, BytesN, Env, Vec, contract, contractevent, contractimpl};
#[cfg(any(test, feature = "v4-pq"))]
mod assets;
#[cfg(any(test, feature = "confidential"))]
mod confidential;
mod hash;
#[cfg(feature = "fleet")]
mod migrate;
#[cfg(feature = "fleet")]
pub use migrate::FleetAdmin;
#[cfg(any(test, feature = "v4-pq"))]
mod pq_registry;
#[path = "../../checkout/src/settle.rs"]
mod settle;
#[cfg(test)]
mod test_assets;
#[cfg(test)]
mod test_confidential;
#[cfg(all(test, feature = "fleet"))]
mod test_migrate;
#[cfg(test)]
mod test_zk;
#[cfg(not(any(test, feature = "v4-pq")))]
#[path = "../../checkout/src/types.rs"]
mod types;
#[cfg(any(test, feature = "v4-pq"))]
#[path = "types_v4.rs"]
mod types;
mod validate;
#[cfg(any(test, feature = "zk-compliance"))]
mod zk;
#[cfg(any(test, feature = "v4-pq"))]
pub use pq_registry::{PqKeyRegistered, StandingItemV4};
use types::Key;
pub use types::{Error, Marker, StandingItem};
#[contract]
pub struct Checkout;
#[contractevent(data_format = "single-value")]
pub struct Settled {
    #[topic]
    pub order_id: BytesN<32>,
    pub digest: BytesN<32>,
}
#[contractimpl]
impl Checkout {
    #[cfg(all(feature = "zk-compliance", not(test), not(feature = "fleet")))]
    pub fn __constructor(
        e: Env,
        native_sac: Address,
        token: Address,
        admin: Address,
    ) -> Result<(), Error> {
        hash::contract_id(&native_sac)?;
        hash::contract_id(&token)?;
        if token == native_sac
            || e.ledger().network_id()
                != e.crypto()
                    .sha256(&soroban_sdk::Bytes::from_slice(
                        &e,
                        b"Test SDF Network ; September 2015",
                    ))
                    .to_bytes()
        {
            return Err(Error::AssetNotAllowed);
        }
        let store = e.storage().instance();
        store.set(&Key::FleetAdmin, &admin);
        store.set(&soroban_sdk::symbol_short!("conf"), &token);
        Ok(())
    }
    #[cfg(any(test, feature = "zk-compliance"))]
    pub fn register_zk_vk(e: Env, vk: soroban_sdk::Bytes) -> Result<BytesN<32>, Error> {
        zk::register(&e, vk)
    }
    #[cfg(all(
        feature = "confidential",
        not(test),
        not(feature = "zk-compliance"),
        not(feature = "fleet")
    ))]
    pub fn __constructor(e: Env, native_sac: Address, token: Address) -> Result<(), Error> {
        hash::contract_id(&native_sac)?;
        hash::contract_id(&token)?;
        if token == native_sac
            || e.ledger().network_id()
                != BytesN::from_array(
                    &e,
                    &[
                        0xce, 0xe0, 0x30, 0x2d, 0x59, 0x84, 0x4d, 0x32, 0xbd, 0xca, 0x91, 0x5c,
                        0x82, 0x03, 0xdd, 0x44, 0xb3, 0x3f, 0xbb, 0x7e, 0xdc, 0x19, 0x05, 0x1e,
                        0xa3, 0x7a, 0xbe, 0xdf, 0x28, 0xec, 0xd4, 0x72,
                    ],
                )
        {
            return Err(Error::AssetNotAllowed);
        }
        let store = e.storage().instance();
        store.set(&Key::Native, &native_sac);
        store.set(&soroban_sdk::symbol_short!("conf"), &token);
        Ok(())
    }
    #[cfg(all(feature = "fleet", not(test)))]
    pub fn __constructor(
        e: Env,
        native_sac: Address,
        usdc_sac: Address,
        fleet_admin: Option<FleetAdmin>,
    ) -> Result<(), Error> {
        migrate::initialize(&e, native_sac, usdc_sac, fleet_admin)
    }
    #[cfg(any(
        test,
        all(
            feature = "v4-pq",
            not(any(feature = "confidential", feature = "fleet"))
        )
    ))]
    pub fn __constructor(e: Env, native_sac: Address, usdc_sac: Address) -> Result<(), Error> {
        hash::contract_id(&native_sac)?;
        hash::contract_id(&usdc_sac)?;
        if native_sac == usdc_sac {
            return Err(Error::AssetNotAllowed);
        }
        let store = e.storage().instance();
        store.set(&Key::Native, &native_sac);
        store.set(&Key::AllowedAsset(native_sac), &true);
        store.set(&Key::AllowedAsset(usdc_sac), &true);
        Ok(())
    }
    #[cfg(not(any(test, feature = "v4-pq")))]
    pub fn __constructor(e: Env, native_sac: Address) -> Result<(), Error> {
        hash::contract_id(&native_sac)?;
        e.storage().instance().set(&Key::Native, &native_sac);
        Ok(())
    }
    pub fn settled(e: Env, payer: Address, order_id: BytesN<32>) -> Option<Marker> {
        e.storage().persistent().get(&Key::Order(payer, order_id))
    }
    #[cfg(feature = "fleet")]
    pub fn schema_version(e: Env) -> Result<u32, Error> {
        migrate::version(&e)
    }
    #[cfg(feature = "fleet")]
    pub fn fleet_members(e: Env) -> Vec<Address> {
        migrate::members(&e)
    }
    #[cfg(feature = "fleet")]
    pub fn advance_schema(e: Env, expected: u32, target: BytesN<32>) -> Result<u32, Error> {
        migrate::advance(&e, expected, target)
    }
    #[cfg(feature = "fleet")]
    pub fn migrate_fleet(
        e: Env,
        target_wasm_hash: BytesN<32>,
        migration_data: soroban_sdk::Bytes,
    ) -> Result<u32, Error> {
        migrate::upgrade(&e, target_wasm_hash, migration_data)
    }
    #[cfg(any(test, feature = "v4-pq"))]
    pub fn register_pq_key(
        e: Env,
        owner: Address,
        pk: BytesN<1312>,
        pop_sig: BytesN<2420>,
    ) -> Result<BytesN<32>, Error> {
        pq_registry::register(&e, owner, pk, pop_sig)
    }
    #[cfg(any(test, feature = "v4-pq"))]
    pub fn get_pq_key(e: Env, owner: Address, key_id: BytesN<32>) -> Option<BytesN<1312>> {
        pq_registry::get(&e, &owner, &key_id)
    }
    pub fn checkout(
        e: Env,
        payer: Address,
        order_id: BytesN<32>,
        items: Vec<StandingItem>,
    ) -> Result<BytesN<32>, Error> {
        payer.require_auth();
        let asset: Address = e
            .storage()
            .instance()
            .get(&Key::Native)
            .ok_or(Error::InvalidItems)?;
        #[cfg(any(test, feature = "v4-pq"))]
        for item in items.iter() {
            hash::account(&item.payee)?;
        }
        validate::items(&e, &payer, &items)?;
        validate::grants(&e, &asset, &payer, &items)?;
        let digest = hash::order(&e, &asset, &payer, &order_id, &items)?;

        settle::pay(&e, &asset, &payer, &order_id, &digest, &items)?;
        Settled {
            order_id,
            digest: digest.clone(),
        }
        .publish(&e);
        Ok(digest)
    }
    #[cfg(any(test, feature = "v4-pq"))]
    pub fn checkout_v4(
        e: Env,
        payer: Address,
        order_id: BytesN<32>,
        asset: Address,
        settlement_mode: u32,
        items: Vec<StandingItemV4>,
        inline_pq_keys: Vec<BytesN<1312>>,
        confidential_payload: Option<soroban_sdk::Bytes>,
        zk_proof: Option<soroban_sdk::Bytes>,
    ) -> Result<BytesN<32>, Error> {
        payer.require_auth();
        #[cfg(any(test, feature = "zk-compliance"))]
        if settlement_mode == 2 {
            let proof = zk_proof.ok_or(Error::ZkInputMismatch)?;
            let data = confidential_payload
                .as_ref()
                .ok_or(Error::ConfidentialProofInvalid)?;
            let item = validate::confidential(&e, &payer, &order_id, &items, data)?;
            zk::verify(&e, &payer, &order_id, &asset, &item, data, &proof)?;
            return confidential::checkout(
                &e,
                &payer,
                &order_id,
                &asset,
                &items,
                &inline_pq_keys,
                confidential_payload,
                2,
            );
        }
        #[cfg(all(not(feature = "zk-compliance"), any(test, feature = "confidential")))]
        if settlement_mode == 1 && zk_proof.is_none() {
            return confidential::checkout(
                &e,
                &payer,
                &order_id,
                &asset,
                &items,
                &inline_pq_keys,
                confidential_payload,
                #[cfg(test)]
                1,
            );
        }
        if !e
            .storage()
            .instance()
            .has(&Key::AllowedAsset(asset.clone()))
        {
            return Err(Error::AssetNotAllowed);
        }
        if settlement_mode != 0 || confidential_payload.is_some() || zk_proof.is_some() {
            return Err(Error::InvalidItems);
        }
        validate::items_v4(&e, &payer, &items)?;
        validate::grants_v4(&e, &asset, &payer, &items, &inline_pq_keys)?;
        let digest = hash::order_v4(&e, &asset, &payer, &order_id, &items)?;
        pq_registry::pay_v4(&e, &asset, &payer, &order_id, &digest, &items)?;
        let mut payee_mux_ids = Vec::new(&e);
        for item in items.iter() {
            payee_mux_ids.push_back(item.payee_mux_id);
        }
        assets::SettledV4 {
            asset,
            settlement_mode,
            payee_mux_ids,
            order_id,
            digest: digest.clone(),
        }
        .publish(&e);
        Ok(digest)
    }
}
#[cfg(test)]
mod test;
#[cfg(test)]
#[path = "../../checkout/src/test_atomicity.rs"]
mod test_atomicity;
#[cfg(test)]
mod test_pq;
#[cfg(test)]
#[path = "../../checkout/src/test_storage.rs"]
mod test_storage;
#[cfg(test)]
mod test_validation;
const MAX_LICENSES: u32 = 16;
#[cfg(test)]
mod multitrack;
#[cfg(test)]
mod test_generated {
    const MIN: usize = 1;
    const MAX: usize = super::MAX_LICENSES as usize;
    include!("../../checkout/src/test_generated.rs");
}
