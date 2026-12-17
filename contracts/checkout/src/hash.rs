use super::*;
use soroban_sdk::{Bytes, address_payload::AddressPayload};
pub fn contract_id(a: &Address) -> Result<BytesN<32>, Error> {
    match a.to_payload() {
        Some(AddressPayload::ContractIdHash(b)) => Ok(b),
        _ => Err(Error::InvalidItems),
    }
}
pub fn account(a: &Address) -> Result<BytesN<32>, Error> {
    match a.to_payload() {
        Some(AddressPayload::AccountIdPublicKeyEd25519(b)) => Ok(b),
        _ => Err(Error::InvalidItems),
    }
}
pub fn order(
    e: &Env,
    asset: &Address,
    payer: &Address,
    id: &BytesN<32>,
    items: &Vec<Item>,
) -> Result<BytesN<32>, Error> {
    let mut b = Bytes::from_slice(e, b"StemProof/v1/order\0");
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
        let mut i = Bytes::from_slice(e, b"StemProof/v1/item\0");
        i.push_back(x.slot as u8);
        for v in [x.musician, x.source, x.terms, account(&x.payee)?] {
            i.append(v.as_bytes())
        }
        i.extend_from_slice(&x.price.to_be_bytes());
        i.extend_from_slice(&x.accept_before.to_be_bytes());
        b.append(e.crypto().sha256(&i).to_bytes().as_bytes())
    }
    Ok(e.crypto().sha256(&b).to_bytes())
}
pub fn consent(e: &Env, digest: &BytesN<32>, slot: u8) -> Bytes {
    let mut b = Bytes::from_slice(e, b"StemProof/v1/consent\0");
    b.append(digest.as_bytes());
    b.push_back(slot);
    e.crypto().sha256(&b).to_bytes().into()
}

/// SEP-53 over the UTF-8 action and lowercase hex consent digest.
pub fn wallet_consent(e: &Env, digest: &Bytes) -> Bytes {
    let mut payload =
        Bytes::from_slice(e, b"Stellar Signed Message:\nStemProof: approve license\n");
    let digits = b"0123456789abcdef";
    let mut hex = [0u8; 64];
    for (i, b) in digest.iter().enumerate() {
        hex[2 * i] = digits[(b >> 4) as usize];
        hex[2 * i + 1] = digits[(b & 15) as usize];
    }
    payload.extend_from_slice(&hex);
    e.crypto().sha256(&payload).to_bytes().into()
}
