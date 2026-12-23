#![cfg_attr(target_family = "wasm", no_std)]
use soroban_sdk::{Address, BytesN, Env, Vec, contract, contractevent, contractimpl};
mod hash;
#[path = "../../checkout/src/settle.rs"]
mod settle;
#[path = "../../checkout/src/types.rs"]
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
}
#[cfg(test)]
mod test;
#[cfg(test)]
#[path = "../../checkout/src/test_atomicity.rs"]
mod test_atomicity;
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
