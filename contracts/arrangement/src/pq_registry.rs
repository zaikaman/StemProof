use super::*;
use soroban_sdk::{Address, Bytes, BytesN, Env, Vec, contractevent, contracttype};

pub const CTX_PQ_KEY_POP: &[u8] = b"StemProof/v4/pq_key_pop";
pub const CTX_STANDING_GRANT: &[u8] = b"StemProof/v4/standing_grant";
pub const CTX_PRIVATE_GRANT: &[u8] = b"StemProof/v4/private_grant";
#[cfg(test)]
pub const CTX_EDITION: &[u8] = b"StemProof/v4/edition";
const PRE_PQ_KEY_POP: &[u8] = b"StemProof/v4/pq_key_pop\0";
const PRE_PQ_KEY_BIND: &[u8] = b"StemProof/v4/pq_key_bind\0";
const PRE_WALLET_BIND_MSG: &[u8] = b"Stellar Signed Message:\nStemProof: bind pq key\n";

#[contracttype]
#[derive(Clone)]
pub enum PqStorageKey {
    PqKey(Address, BytesN<32>),
}

#[contractevent(data_format = "single-value")]
pub struct PqKeyRegistered {
    #[topic]
    pub owner: Address,
    pub key_id: BytesN<32>,
}

#[contracttype]
#[derive(Clone)]
pub struct StandingItemV4 {
    pub slot: u32,
    pub musician: BytesN<32>,
    pub payee: Address,
    pub source: BytesN<32>,
    pub min_price: u64,
    pub allowed_flags: u32,
    pub use_code: u32,
    pub valid_from: u64,
    pub valid_until: u64,
    pub agreement_digest: BytesN<32>,
    pub grant_signature: BytesN<64>,
    pub price: u64,
    pub granted_flags: u32,
    pub terms: BytesN<32>,
    pub payee_mux_id: Option<u64>,
    pub pq_key_id: Option<BytesN<32>>,
    pub inline_pq_index: Option<u32>,
    pub pq_sig: Option<BytesN<2420>>,
    pub wallet_pq_binding_sig: Option<BytesN<64>>,
}

impl StandingItemV4 {
    pub fn as_v3(&self) -> StandingItem {
        StandingItem {
            slot: self.slot,
            musician: self.musician.clone(),
            payee: self.payee.clone(),
            source: self.source.clone(),
            min_price: self.min_price,
            allowed_flags: self.allowed_flags,
            use_code: self.use_code,
            valid_from: self.valid_from,
            valid_until: self.valid_until,
            agreement_digest: self.agreement_digest.clone(),
            grant_signature: self.grant_signature.clone(),
            price: self.price,
            granted_flags: self.granted_flags,
            terms: self.terms.clone(),
        }
    }
}

pub fn key_id(e: &Env, pk: &BytesN<1312>) -> BytesN<32> {
    e.crypto().sha256(pk.as_bytes()).to_bytes()
}

pub fn pop_message(e: &Env, owner: &Address, kid: &BytesN<32>) -> Result<BytesN<32>, Error> {
    let mut b = Bytes::from_slice(e, PRE_PQ_KEY_POP);
    b.append(e.ledger().network_id().as_bytes());
    b.append(hash::contract_id(&e.current_contract_address())?.as_bytes());
    b.append(hash::account(owner)?.as_bytes());
    b.append(kid.as_bytes());
    Ok(e.crypto().sha256(&b).to_bytes())
}

pub fn wallet_bind_message(e: &Env, owner: &BytesN<32>, kid: &BytesN<32>) -> Result<Bytes, Error> {
    let mut b = Bytes::from_slice(e, PRE_PQ_KEY_BIND);
    b.append(e.ledger().network_id().as_bytes());
    b.append(hash::contract_id(&e.current_contract_address())?.as_bytes());
    b.append(owner.as_bytes());
    b.append(kid.as_bytes());
    let digest = e.crypto().sha256(&b).to_bytes();
    let mut payload = Bytes::from_slice(e, PRE_WALLET_BIND_MSG);
    let digits = b"0123456789abcdef";
    let mut hex = [0u8; 64];
    for (i, byte) in digest.as_bytes().iter().enumerate() {
        hex[2 * i] = digits[(byte >> 4) as usize];
        hex[2 * i + 1] = digits[(byte & 15) as usize];
    }
    payload.extend_from_slice(&hex);
    Ok(e.crypto().sha256(&payload).to_bytes().into())
}

pub fn register(
    e: &Env,
    owner: Address,
    pk: BytesN<1312>,
    pop_sig: BytesN<2420>,
) -> Result<BytesN<32>, Error> {
    owner.require_auth();
    let _ = hash::account(&owner)?;
    let kid = key_id(e, &pk);
    let msg: Bytes = pop_message(e, &owner, &kid)?.into();
    let ctx = Bytes::from_slice(e, CTX_PQ_KEY_POP);
    e.crypto().ml_dsa_44_verify(&pk, &msg, &pop_sig, &ctx);

    let storage_key = PqStorageKey::PqKey(owner.clone(), kid.clone());
    let store = e.storage().persistent();
    if let Some(existing) = store.get::<_, BytesN<1312>>(&storage_key) {
        if existing != pk {
            return Err(Error::PqKeyMismatch);
        }
        return Ok(kid);
    }
    store.set(&storage_key, &pk);
    PqKeyRegistered {
        owner,
        key_id: kid.clone(),
    }
    .publish(e);
    Ok(kid)
}

pub fn get(e: &Env, owner: &Address, kid: &BytesN<32>) -> Option<BytesN<1312>> {
    e.storage()
        .persistent()
        .get(&PqStorageKey::PqKey(owner.clone(), kid.clone()))
}

pub fn verify_item_pq(
    e: &Env,
    musician_ed25519: &BytesN<32>,
    pq_digest: &BytesN<32>,
    is_private: bool,
    item: &StandingItemV4,
    inline_pq_keys: &Vec<BytesN<1312>>,
) -> Result<(), Error> {
    let Some(ref kid) = item.pq_key_id else {
        if item.inline_pq_index.is_some()
            || item.pq_sig.is_some()
            || item.wallet_pq_binding_sig.is_some()
        {
            return Err(Error::PqSignatureInvalid);
        }
        return Ok(());
    };
    let sig = item.pq_sig.as_ref().ok_or(Error::PqSignatureInvalid)?;
    let musician_addr = Address::from_payload(
        e,
        soroban_sdk::address_payload::AddressPayload::AccountIdPublicKeyEd25519(
            musician_ed25519.clone(),
        ),
    );
    let pk = if let Some(idx) = item.inline_pq_index {
        let inline_pk = inline_pq_keys.get(idx).ok_or(Error::PqKeyNotFound)?;
        if key_id(e, &inline_pk) != *kid {
            return Err(Error::PqKeyMismatch);
        }
        let bind_sig = item
            .wallet_pq_binding_sig
            .as_ref()
            .ok_or(Error::PqSignatureInvalid)?;
        let bind_msg = wallet_bind_message(e, musician_ed25519, kid)?;
        e.crypto()
            .ed25519_verify(musician_ed25519, &bind_msg, bind_sig);
        inline_pk
    } else {
        let stored_pk = get(e, &musician_addr, kid).ok_or(Error::PqKeyNotFound)?;
        if key_id(e, &stored_pk) != *kid {
            return Err(Error::PqKeyMismatch);
        }
        stored_pk
    };
    let ctx = Bytes::from_slice(
        e,
        if is_private {
            CTX_PRIVATE_GRANT
        } else {
            CTX_STANDING_GRANT
        },
    );
    let msg: Bytes = pq_digest.clone().into();
    e.crypto().ml_dsa_44_verify(&pk, &msg, sig, &ctx);
    Ok(())
}

pub fn pay_v4(
    e: &Env,
    asset: &Address,
    payer: &Address,
    id: &BytesN<32>,
    digest: &BytesN<32>,
    items: &Vec<StandingItemV4>,
) -> Result<(), Error> {
    let key = Key::Order(payer.clone(), id.clone());
    let store = e.storage().persistent();
    if let Some(marker) = store.get::<_, Marker>(&key) {
        return Err(if marker.digest == *digest {
            Error::AlreadySettled
        } else {
            Error::OrderConflict
        });
    }
    store.set(
        &key,
        &Marker {
            digest: digest.clone(),
            ledger: e.ledger().sequence(),
        },
    );
    let sac = soroban_sdk::token::Client::new(e, asset);
    for x in items.iter() {
        if x.payee != *payer {
            sac.transfer(payer, &assets::target(e, &x)?, &i128::from(x.price));
        }
    }
    Ok(())
}
