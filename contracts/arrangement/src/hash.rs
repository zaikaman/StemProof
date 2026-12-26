use super::*;
use soroban_sdk::{Bytes, address_payload::AddressPayload};
pub fn contract_id(a: &Address) -> Result<BytesN<32>, Error> {
    match a.to_payload() {
        Some(AddressPayload::ContractIdHash(b)) => Ok(b),
        _ => Err(Error::InvalidItems),
    }
}
#[cfg(feature = "smart-account-payer")]
pub fn payer_bytes(a: &Address) -> Result<BytesN<32>, Error> {
    match a.to_payload() {
        Some(AddressPayload::AccountIdPublicKeyEd25519(b))
        | Some(AddressPayload::ContractIdHash(b)) => Ok(b),
        None => Err(Error::InvalidItems),
    }
}
#[cfg(not(feature = "smart-account-payer"))]
pub fn payer_bytes(a: &Address) -> Result<BytesN<32>, Error> {
    account(a)
}
pub fn account(a: &Address) -> Result<BytesN<32>, Error> {
    match a.to_payload() {
        Some(AddressPayload::AccountIdPublicKeyEd25519(b)) => Ok(b),
        _ => Err(Error::InvalidItems),
    }
}
pub fn standing_grant(e: &Env, asset: &Address, x: &StandingItem) -> Result<BytesN<32>, Error> {
    let mut b = Bytes::from_slice(e, b"StemProof/v3/standing_grant\0");
    for v in [
        e.ledger().network_id(),
        contract_id(&e.current_contract_address())?,
        contract_id(asset)?,
    ] {
        b.append(v.as_bytes())
    }

    b.append(x.musician.as_bytes());
    b.append(account(&x.payee)?.as_bytes());
    b.append(x.source.as_bytes());
    b.extend_from_slice(&x.min_price.to_be_bytes());
    b.extend_from_slice(&(x.allowed_flags as u16).to_be_bytes());
    b.push_back(x.use_code as u8);
    b.extend_from_slice(&x.valid_from.to_be_bytes());
    b.extend_from_slice(&x.valid_until.to_be_bytes());
    b.append(x.agreement_digest.as_bytes());
    Ok(e.crypto().sha256(&b).to_bytes())
}
pub fn item(e: &Env, grant: &BytesN<32>, x: &StandingItem) -> BytesN<32> {
    let mut b = Bytes::from_slice(e, b"StemProof/v3/item\0");
    b.push_back(x.slot as u8);
    b.append(grant.as_bytes());
    b.append(x.terms.as_bytes());
    b.extend_from_slice(&x.price.to_be_bytes());
    b.extend_from_slice(&(x.granted_flags as u16).to_be_bytes());
    e.crypto().sha256(&b).to_bytes()
}
pub fn order(
    e: &Env,
    asset: &Address,
    payer: &Address,
    id: &BytesN<32>,
    items: &Vec<StandingItem>,
) -> Result<BytesN<32>, Error> {
    let mut b = Bytes::from_slice(e, b"StemProof/v3/order\0");
    for v in [
        e.ledger().network_id(),
        contract_id(&e.current_contract_address())?,
        contract_id(asset)?,
        account(payer)?,
        id.clone(),
    ] {
        b.append(v.as_bytes())
    }
    for x in items.iter() {
        b.append(item(e, &standing_grant(e, asset, &x)?, &x).as_bytes())
    }
    Ok(e.crypto().sha256(&b).to_bytes())
}
/// SEP-53 over the UTF-8 action and lowercase hex grant digest.
pub fn wallet_grant(e: &Env, digest: &BytesN<32>) -> Bytes {
    let mut payload = Bytes::from_slice(e, b"Stellar Signed Message:\nStemProof: publish stem\n");
    let digits = b"0123456789abcdef";
    let mut hex = [0u8; 64];
    for (i, b) in digest.as_bytes().iter().enumerate() {
        hex[2 * i] = digits[(b >> 4) as usize];
        hex[2 * i + 1] = digits[(b & 15) as usize];
    }
    payload.extend_from_slice(&hex);
    e.crypto().sha256(&payload).to_bytes().into()
}
#[cfg(any(test, feature = "private-offers"))]
pub fn wallet_private(
    e: &Env,
    grant: &BytesN<32>,
    payer: &Address,
    terms: &BytesN<32>,
) -> Result<Bytes, Error> {
    let mut b = Bytes::from_slice(e, b"StemProof/v3/private_grant\0");
    b.append(grant.as_bytes());
    b.append(account(payer)?.as_bytes());
    b.append(terms.as_bytes());
    let payload = Bytes::from_slice(e, b"Stellar Signed Message:\nStemProof: sign permission\n");
    Ok(wallet_payload(
        e,
        payload,
        &e.crypto().sha256(&b).to_bytes(),
    ))
}
#[cfg(any(test, feature = "private-offers"))]
fn wallet_payload(e: &Env, mut payload: Bytes, digest: &BytesN<32>) -> Bytes {
    let digits = b"0123456789abcdef";
    let mut hex = [0u8; 64];
    for (i, b) in digest.as_bytes().iter().enumerate() {
        hex[2 * i] = digits[(b >> 4) as usize];
        hex[2 * i + 1] = digits[(b & 15) as usize];
    }
    payload.extend_from_slice(&hex);
    e.crypto().sha256(&payload).to_bytes().into()
}

#[cfg(any(test, feature = "v4-pq"))]
pub fn standing_grant_v4(
    e: &Env,
    asset: &Address,
    x: &pq_registry::StandingItemV4,
) -> Result<BytesN<32>, Error> {
    let mut b = Bytes::from_slice(e, b"StemProof/v4/standing_grant\0");
    for v in [
        e.ledger().network_id(),
        contract_id(&e.current_contract_address())?,
        contract_id(asset)?,
    ] {
        b.append(v.as_bytes())
    }
    b.append(x.musician.as_bytes());
    let target = assets::target(e, x)?;
    let raw = if target.id().is_some() {
        contract_id(&x.payee)?
    } else {
        account(&x.payee)?
    };
    b.append(raw.as_bytes());
    match x.payee_mux_id {
        Some(mux) => {
            b.push_back(1);
            b.extend_from_slice(&mux.to_be_bytes());
        }
        None => b.push_back(0),
    }
    b.append(x.source.as_bytes());
    b.extend_from_slice(&x.min_price.to_be_bytes());
    b.extend_from_slice(&(x.allowed_flags as u16).to_be_bytes());
    b.push_back(x.use_code as u8);
    b.extend_from_slice(&x.valid_from.to_be_bytes());
    b.extend_from_slice(&x.valid_until.to_be_bytes());
    b.append(x.agreement_digest.as_bytes());
    match &x.pq_key_id {
        Some(kid) => {
            b.push_back(1);
            b.append(kid.as_bytes());
        }
        None => b.push_back(0),
    }
    Ok(e.crypto().sha256(&b).to_bytes())
}

#[cfg(any(test, feature = "v4-pq"))]
pub fn private_grant_digest_v4(
    e: &Env,
    grant: &BytesN<32>,
    payer: &Address,
    terms: &BytesN<32>,
) -> Result<BytesN<32>, Error> {
    let mut b = Bytes::from_slice(e, b"StemProof/v4/private_grant\0");
    b.append(grant.as_bytes());
    b.append(payer_bytes(payer)?.as_bytes());
    b.append(terms.as_bytes());
    Ok(e.crypto().sha256(&b).to_bytes())
}

#[cfg(any(test, feature = "v4-pq"))]
pub fn wallet_private_v4(e: &Env, digest: &BytesN<32>) -> Bytes {
    let payload = Bytes::from_slice(e, b"Stellar Signed Message:\nStemProof: sign permission\n");
    wallet_payload(e, payload, digest)
}

#[cfg(any(test, feature = "v4-pq"))]
pub fn item_v4(e: &Env, grant: &BytesN<32>, x: &pq_registry::StandingItemV4) -> BytesN<32> {
    let mut b = Bytes::from_slice(e, b"StemProof/v4/item\0");
    b.push_back(x.slot as u8);
    b.append(grant.as_bytes());
    b.append(x.terms.as_bytes());
    b.extend_from_slice(&x.price.to_be_bytes());
    b.extend_from_slice(&(x.granted_flags as u16).to_be_bytes());
    match x.payee_mux_id {
        Some(mux) => {
            b.push_back(1);
            b.extend_from_slice(&mux.to_be_bytes());
        }
        None => b.push_back(0),
    }
    match &x.pq_key_id {
        Some(kid) => {
            b.push_back(1);
            b.append(kid.as_bytes());
        }
        None => b.push_back(0),
    }
    e.crypto().sha256(&b).to_bytes()
}

#[cfg(any(test, feature = "v4-pq"))]
pub fn order_v4(
    e: &Env,
    asset: &Address,
    payer: &Address,
    id: &BytesN<32>,
    items: &Vec<pq_registry::StandingItemV4>,
) -> Result<BytesN<32>, Error> {
    let mut b = Bytes::from_slice(e, b"StemProof/v4/order\0");
    for v in [
        e.ledger().network_id(),
        contract_id(&e.current_contract_address())?,
        contract_id(asset)?,
    ] {
        b.append(v.as_bytes())
    }
    b.extend_from_slice(&0u32.to_be_bytes());
    b.append(payer_bytes(payer)?.as_bytes());
    b.append(id.as_bytes());
    for x in items.iter() {
        b.append(item_v4(e, &standing_grant_v4(e, asset, &x)?, &x).as_bytes())
    }
    Ok(e.crypto().sha256(&b).to_bytes())
}
#[cfg(any(test, feature = "confidential"))]
pub fn order_v4_mode(
    e: &Env,
    asset: &Address,
    payer: &Address,
    id: &BytesN<32>,
    items: &Vec<StandingItemV4>,
    mode: u32,
) -> Result<BytesN<32>, Error> {
    let mut b = Bytes::from_slice(e, b"StemProof/v4/order\0");
    for v in [
        e.ledger().network_id(),
        contract_id(&e.current_contract_address())?,
        contract_id(asset)?,
    ] {
        b.append(v.as_bytes())
    }
    b.extend_from_slice(&mode.to_be_bytes());
    b.append(payer_bytes(payer)?.as_bytes());
    b.append(id.as_bytes());
    for x in items.iter() {
        b.append(item_v4(e, &standing_grant_v4(e, asset, &x)?, &x).as_bytes())
    }
    Ok(e.crypto().sha256(&b).to_bytes())
}
