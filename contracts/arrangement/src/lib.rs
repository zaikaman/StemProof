#![cfg_attr(target_family = "wasm", no_std)]
#![allow(clippy::too_many_arguments)]
use soroban_sdk::{Address, BytesN, Env, Vec, contract, contractevent, contractimpl};
#[cfg(any(test, feature = "v4"))]
mod assets;
#[cfg(any(test, feature = "v4"))]
mod confidential;
mod hash;
#[cfg(any(test, feature = "v4"))]
mod migrate;
#[cfg(any(test, feature = "v4"))]
pub use migrate::FleetAdmin;
#[cfg(feature = "plonk")]
mod plonk;
#[cfg(any(test, feature = "v4"))]
mod pq_registry;
#[path = "../../checkout/src/settle.rs"]
mod settle;
#[cfg(test)]
mod test_assets;
#[cfg(test)]
mod test_confidential;
#[cfg(test)]
mod test_migrate;
#[cfg(all(test, not(feature = "plonk")))]
mod test_zk;
#[cfg(all(feature = "plonk", feature = "mpc"))]
compile_error!("Use separate PLONK and Groth16 MPC releases.");
#[cfg(not(any(test, feature = "v4")))]
#[path = "../../checkout/src/types.rs"]
mod types;
#[cfg(any(test, feature = "v4"))]
#[path = "types_v4.rs"]
mod types;
mod validate;
#[cfg(any(test, feature = "v4"))]
mod zk;
#[cfg(any(test, feature = "v4"))]
pub use pq_registry::{PqKeyRegistered, StandingItemV4};
use types::Key;
pub use types::{Error, Marker, StandingItem};
#[cfg(any(test, feature = "v4"))]
pub use zk::ZkVkRegistered;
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
    #[cfg(any(test, feature = "v4"))]
    pub fn __constructor(
        e: Env,
        native_sac: Address,
        allowed_assets: Vec<Address>,
        confidential_assets: Vec<Address>,
        fleet_admin: Option<FleetAdmin>,
    ) -> Result<(), Error> {
        migrate::initialize(
            &e,
            native_sac,
            allowed_assets,
            confidential_assets,
            fleet_admin,
        )
    }
    #[cfg(not(any(test, feature = "v4")))]
    pub fn __constructor(e: Env, native_sac: Address) -> Result<(), Error> {
        hash::contract_id(&native_sac)?;
        e.storage().instance().set(&Key::Native, &native_sac);
        Ok(())
    }
    pub fn settled(e: Env, payer: Address, order_id: BytesN<32>) -> Option<Marker> {
        e.storage().persistent().get(&Key::Order(payer, order_id))
    }
    #[cfg(any(test, feature = "v4"))]
    pub fn register_zk_vk(e: Env, vk: soroban_sdk::Bytes) -> Result<BytesN<32>, Error> {
        zk::register(&e, vk)
    }
    #[cfg(feature = "plonk")]
    pub fn verify_plonk(e: Env, proof: soroban_sdk::Bytes) -> Result<BytesN<32>, Error> {
        plonk::diagnostic(&e, &proof)
    }
    #[cfg(feature = "mpc")]
    pub fn activate_zk_vk(e: Env, id: BytesN<32>, manifest: BytesN<32>) -> Result<(), Error> {
        mpc::activate(&e, id, manifest)
    }
    #[cfg(feature = "mpc")]
    pub fn retire_zk_vk(e: Env, id: BytesN<32>) -> Result<(), Error> {
        mpc::retire(&e, id)
    }
    #[cfg(feature = "mpc")]
    pub fn active_zk_vk(e: Env) -> Option<(BytesN<32>, BytesN<32>)> {
        mpc::active(&e)
    }
    #[cfg(any(test, feature = "v4"))]
    pub fn schema_version(e: Env) -> Result<u32, Error> {
        migrate::version(&e)
    }
    #[cfg(any(test, feature = "v4"))]
    pub fn fleet_members(e: Env) -> Vec<Address> {
        migrate::members(&e)
    }
    #[cfg(any(test, feature = "v4"))]
    pub fn advance_schema(e: Env, expected: u32, target: BytesN<32>) -> Result<u32, Error> {
        migrate::advance(&e, expected, target)
    }
    #[cfg(any(test, feature = "v4"))]
    pub fn migrate_fleet(
        e: Env,
        target_wasm_hash: BytesN<32>,
        migration_data: soroban_sdk::Bytes,
    ) -> Result<u32, Error> {
        migrate::upgrade(&e, target_wasm_hash, migration_data)
    }
    #[cfg(any(test, feature = "v4"))]
    pub fn register_pq_key(
        e: Env,
        owner: Address,
        pk: BytesN<1312>,
        pop_sig: BytesN<2420>,
    ) -> Result<BytesN<32>, Error> {
        pq_registry::register(&e, owner, pk, pop_sig)
    }
    #[cfg(any(test, feature = "v4"))]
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
        #[cfg(any(test, feature = "v4"))]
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
    #[cfg(any(test, feature = "v4"))]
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
        match settlement_mode {
            0 => {
                if !e
                    .storage()
                    .instance()
                    .has(&Key::AllowedAsset(asset.clone()))
                {
                    return Err(Error::AssetNotAllowed);
                }
                if confidential_payload.is_some() || zk_proof.is_some() {
                    return Err(Error::InvalidItems);
                }
                validate::items_v4(&e, &payer, &items)?;
                validate::grants_v4(&e, &asset, &payer, &items, &inline_pq_keys)?;
                let digest = hash::order_v4_mode(&e, &asset, &payer, &order_id, &items, 0)?;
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
            1 => confidential::checkout(
                &e,
                &payer,
                &order_id,
                &asset,
                &items,
                &inline_pq_keys,
                confidential_payload,
                zk_proof,
                1,
            ),
            2 => {
                if !e
                    .storage()
                    .instance()
                    .has(&Key::ConfidentialAsset(asset.clone()))
                {
                    return Err(Error::AssetNotAllowed);
                }
                if zk_proof.is_none() {
                    return Err(Error::ZkInputMismatch);
                }
                confidential::checkout(
                    &e,
                    &payer,
                    &order_id,
                    &asset,
                    &items,
                    &inline_pq_keys,
                    confidential_payload,
                    zk_proof,
                    2,
                )
            }
            _ => Err(Error::InvalidItems),
        }
    }
}
#[cfg(feature = "mpc")]
mod mpc;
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
