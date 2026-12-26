use super::*;
use soroban_sdk::{
    Bytes, Map, Symbol, TryFromVal, Val,
    crypto::bn254::{Bn254Fr, Bn254G1Affine as G1, Bn254G2Affine as G2},
    xdr::FromXdr,
};
const INVALID: Error = Error::ZkInputMismatch;
const SIZE: u32 = 708;
const SIGNALS: u32 = 164;

pub fn register(e: &Env, vk: Bytes) -> Result<BytesN<32>, Error> {
    let admin: Address = e
        .storage()
        .instance()
        .get(&Key::FleetAdmin)
        .ok_or(Error::Unauthorized)?;
    admin.require_auth();
    let id = e.crypto().sha256(&vk).to_bytes();
    if vk.len() != 1088
        || id
            != e.crypto()
                .sha256(&Bytes::from_slice(
                    e,
                    include_bytes!("../../../circuits/private-terms/vk.bin"),
                ))
                .to_bytes()
    {
        return Err(Error::ZkVkNotFound);
    }
    let key = Key::ZkVk(id.clone());
    if !e.storage().persistent().has(&key) {
        e.storage().persistent().set(&key, &vk);
    }
    Ok(id)
}
fn part<const N: usize>(b: &Bytes, offset: u32) -> BytesN<N> {
    b.slice(offset..offset + N as u32).try_into().unwrap()
}
pub(super) fn pairing(e: &Env, b: &Bytes) -> Result<(), Error> {
    if b.len() != SIZE || b.slice(..4) != Bytes::from_slice(e, b"ZKPF") {
        return Err(INVALID);
    }
    let vk: Bytes = e
        .storage()
        .persistent()
        .get(&Key::ZkVk(part(b, 4)))
        .ok_or(Error::ZkVkNotFound)?;
    let mut acc = G1::from_bytes(part(&vk, 448));
    let bn = e.crypto().bn254();
    for i in 0..9 {
        let raw = part(b, SIGNALS + 32 * i);
        let s = Bn254Fr::from_bytes(raw.clone());
        if raw.to_array()
            >= [
                0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81,
                0x58, 0x5d, 0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93,
                0xf0, 0, 0, 1,
            ]
        {
            return Err(INVALID);
        }
        acc = bn.g1_add(
            &acc,
            &bn.g1_mul(&G1::from_bytes(part(&vk, 512 + i * 64)), &s),
        );
    }
    let a = G1::from_bytes(part(b, 452));
    let c = G1::from_bytes(part(b, 644));
    if !bn.pairing_check(
        soroban_sdk::vec![e, a, -G1::from_bytes(part(&vk, 0)), -acc, -c],
        soroban_sdk::vec![
            e,
            G2::from_bytes(part(b, 516)),
            G2::from_bytes(part(&vk, 64)),
            G2::from_bytes(part(&vk, 192)),
            G2::from_bytes(part(&vk, 320))
        ],
    ) {
        return Err(Error::ZkProofInvalid);
    }
    Ok(())
}
fn commitment(e: &Env, transfer: &Bytes) -> Result<Bytes, Error> {
    let obj = Map::<Symbol, Val>::from_xdr(e, transfer).map_err(|_| INVALID)?;
    let payload = obj
        .get(soroban_sdk::symbol_short!("payload"))
        .ok_or(INVALID)?;
    let fields = Map::<Symbol, Bytes>::try_from_val(e, &payload).map_err(|_| INVALID)?;
    fields.get(Symbol::new(e, "c_transfer")).ok_or(INVALID)
}
pub fn verify(
    e: &Env,
    payer: &Address,
    id: &BytesN<32>,
    asset: &Address,
    x: &StandingItemV4,
    data: &Bytes,
    b: &Bytes,
) -> Result<(), Error> {
    let grant =
        hash::private_grant_digest_v4(e, &hash::standing_grant_v4(e, asset, x)?, payer, id)?;
    let mut binding = Bytes::new(e);
    for v in [
        e.ledger().network_id(),
        hash::contract_id(&e.current_contract_address())?,
        id.clone(),
        grant,
    ] {
        binding.append(v.as_bytes());
    }
    if b.len() != SIZE
        || b.slice(36..164) != binding
        || part::<32>(b, 164) != x.agreement_digest
        || b.slice(292..356) != commitment(e, data)?
    {
        return Err(INVALID);
    }
    let digest = e.crypto().sha256(&binding).to_bytes();
    let mut expected = Bytes::new(e);
    for i in [0, 16] {
        expected.extend_from_slice(&[0; 16]);
        expected.append(&digest.as_bytes().slice(i..i + 16));
    }
    if b.slice(228..292) != expected {
        return Err(INVALID);
    }
    expected = Bytes::new(e);
    for n in [x.granted_flags as u64, x.valid_from, x.valid_until] {
        expected.extend_from_slice(&[0; 24]);
        expected.extend_from_slice(&n.to_be_bytes());
    }
    if b.slice(356..452) != expected {
        return Err(INVALID);
    }
    pairing(e, b)
}
