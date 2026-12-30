#![cfg_attr(target_family = "wasm", no_std)]
use soroban_sdk::{Address, BytesN, Env, Vec, contract, contractevent, contractimpl};
mod hash;
mod settle;
mod types;
mod validate;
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
    pub fn __constructor(e: Env, native_sac: Address) -> Result<(), Error> {
        hash::contract_id(&native_sac)?;
        e.storage().instance().set(&Key::Native, &native_sac);
        Ok(())
    }
    pub fn settled(e: Env, payer: Address, order_id: BytesN<32>) -> Option<Marker> {
        e.storage().persistent().get(&Key::Order(payer, order_id))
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
        validate::items(&e, &payer, &items)?;
        validate::grants(&e, &asset, &items)?;
        let digest = hash::order(&e, &asset, &payer, &order_id, &items)?;

        settle::pay(&e, &asset, &payer, &order_id, &digest, &items)?;
        Settled {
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
mod test_atomicity;
#[cfg(test)]
mod test_storage;
#[cfg(test)]
mod test_validation;
#[cfg(test)]
mod test_generated {
    const MIN: usize = 3;
    const MAX: usize = 3;
    include!("../../checkout/src/test_generated.rs");
}
#[cfg(kani)]
mod kani_proofs;
