//! Upgrade-only mode 2 gate. Historical registrations grant no activation rights.
use super::*;
use soroban_sdk::{Bytes, contracttype};

const APPROVED: &[u8] = include_bytes!("../../../circuits/private-terms/approved.bin");
const DENIED: Error = Error::ZkVkNotFound;

#[contracttype]
pub(super) enum State {
    ActiveZkKey,
    RetiredZkKey(BytesN<32>),
}

#[contractevent]
pub struct ZkKeyChanged {
    #[topic]
    pub id: BytesN<32>,
    pub manifest: BytesN<32>,
    pub enabled: bool,
}

pub fn active(e: &Env) -> Option<(BytesN<32>, BytesN<32>)> {
    e.storage().instance().get(&State::ActiveZkKey)
}

fn matches(pin: &[u8], id: &BytesN<32>, manifest: &BytesN<32>) -> bool {
    pin.len() == 64 && pin[..32] == id.to_array() && pin[32..] == manifest.to_array()
}

// Recheck after every code upgrade, even when an older active entry survives.
pub fn require_active(e: &Env, id: &BytesN<32>) -> Result<(), Error> {
    let (current, manifest) = active(e).ok_or(DENIED)?;
    if current != *id || !matches(APPROVED, id, &manifest) {
        return Err(DENIED);
    }
    Ok(())
}

fn members(e: &Env) -> Result<Vec<Address>, Error> {
    if let FleetAdmin::Council(_, _, count) = migrate::authorize_admin(e, Error::Unauthorized)? {
        let fleet = migrate::members(e);
        if fleet.len() != count {
            return Err(Error::MigrationInvariantFailed);
        }
        Ok(fleet)
    } else {
        Ok(Vec::new(e))
    }
}

pub fn activate(e: &Env, id: BytesN<32>, manifest: BytesN<32>) -> Result<(), Error> {
    let fleet = members(e)?;
    enable(e, &id, &manifest, APPROVED)?;
    for member in fleet.iter() {
        CheckoutClient::new(e, &member).activate_zk_vk(&id, &manifest);
    }
    Ok(())
}

fn enable(e: &Env, id: &BytesN<32>, manifest: &BytesN<32>, pin: &[u8]) -> Result<(), Error> {
    let store = e.storage().persistent();
    let vk: Bytes = store.get(&Key::ZkVk(id.clone())).ok_or(DENIED)?;
    if !matches(pin, id, manifest)
        || active(e).is_some()
        || store.has(&State::RetiredZkKey(id.clone()))
        || e.crypto().sha256(&vk).to_bytes() != *id
        || vk == Bytes::from_slice(e, include_bytes!("../../../circuits/private-terms/vk.bin"))
    {
        return Err(DENIED);
    }
    e.storage()
        .instance()
        .set(&State::ActiveZkKey, &(id, manifest));
    ZkKeyChanged {
        id: id.clone(),
        manifest: manifest.clone(),
        enabled: true,
    }
    .publish(e);
    Ok(())
}

pub fn retire(e: &Env, id: BytesN<32>) -> Result<(), Error> {
    let fleet = members(e)?;
    let (current, manifest) = active(e).ok_or(DENIED)?;
    if current != id {
        return Err(DENIED);
    }
    e.storage()
        .persistent()
        .set(&State::RetiredZkKey(id.clone()), &true);
    e.storage().instance().remove(&State::ActiveZkKey);
    ZkKeyChanged {
        id: id.clone(),
        manifest,
        enabled: false,
    }
    .publish(e);
    for member in fleet.iter() {
        CheckoutClient::new(e, &member).retire_zk_vk(&id);
    }
    Ok(())
}
