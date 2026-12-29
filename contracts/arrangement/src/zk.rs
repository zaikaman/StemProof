use super::*;
use soroban_sdk::{Bytes, Map, Symbol, TryFromVal, Val, contractevent, xdr::FromXdr};

#[cfg(feature = "plonk")]
use crate::plonk::{SIZE, pairing, validate_vk};
#[cfg(not(feature = "plonk"))]
use soroban_sdk::crypto::bn254::{Bn254Fr, Bn254G1Affine as G1, Bn254G2Affine as G2};
const INVALID: Error = Error::ZkInputMismatch;
#[cfg(not(feature = "plonk"))]
const SIZE: u32 = 708;
#[cfg(not(feature = "plonk"))]
const SIGNALS: u32 = 164;
const VK_SIZE: u32 = 1088;

#[cfg(not(feature = "plonk"))]
const BN254_FP_MODULUS_BE: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x97, 0x81, 0x6a, 0x91, 0x68, 0x71, 0xca, 0x8d, 0x3c, 0x20, 0x8c, 0x16, 0xd8, 0x7c, 0xfd, 0x47,
];

#[cfg(not(feature = "plonk"))]
const BN254_FR_MODULUS_BE: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

#[contractevent]
pub struct ZkVkRegistered {
    #[topic]
    pub vk_id: BytesN<32>,
    pub size: u32,
}

fn part<const N: usize>(b: &Bytes, offset: u32) -> BytesN<N> {
    b.slice(offset..offset + N as u32).try_into().unwrap()
}

#[cfg(not(feature = "plonk"))]
fn is_zero<const N: usize>(b: &BytesN<N>) -> bool {
    b.to_array().iter().all(|&byte| byte == 0)
}

#[cfg(not(feature = "plonk"))]
fn check_fp(vk: &Bytes, offset: u32) -> Result<(), Error> {
    if part::<32>(vk, offset).to_array() >= BN254_FP_MODULUS_BE {
        return Err(Error::ZkVkNotFound);
    }
    Ok(())
}

#[cfg(not(feature = "plonk"))]
fn validate_vk(e: &Env, vk: &Bytes) -> Result<(), Error> {
    if vk.len() != VK_SIZE {
        return Err(Error::ZkVkNotFound);
    }
    let bn = e.crypto().bn254();
    let alpha_raw = part::<64>(vk, 0);
    if is_zero(&alpha_raw) {
        return Err(Error::ZkVkNotFound);
    }
    for offset in (0..VK_SIZE).step_by(32) {
        check_fp(vk, offset)?;
    }
    let alpha = G1::from_bytes(alpha_raw);
    if !bn.g1_is_on_curve(&alpha) {
        return Err(Error::ZkVkNotFound);
    }
    for offset in [448u32, 512, 576, 640, 704, 768, 832, 896, 960, 1024] {
        if !bn.g1_is_on_curve(&G1::from_bytes(part::<64>(vk, offset))) {
            return Err(Error::ZkVkNotFound);
        }
    }
    let beta_raw = part::<128>(vk, 64);
    let gamma_raw = part::<128>(vk, 192);
    let delta_raw = part::<128>(vk, 320);
    if is_zero(&beta_raw) || is_zero(&gamma_raw) || is_zero(&delta_raw) {
        return Err(Error::ZkVkNotFound);
    }
    let beta = G2::from_bytes(beta_raw);
    let gamma = G2::from_bytes(gamma_raw);
    let delta = G2::from_bytes(delta_raw);
    // bn254_multi_pairing_check validates canonical Fq2, on-curve, and prime-order
    // subgroup membership on every G2 point in the host and aborts atomically on
    // invalid input; e(alpha, Q) * e(-alpha, Q) == 1 holds for every valid Q.
    let neg_alpha = -alpha.clone();
    let _ = bn.pairing_check(
        soroban_sdk::vec![
            e,
            alpha.clone(),
            neg_alpha.clone(),
            alpha.clone(),
            neg_alpha.clone(),
            alpha,
            neg_alpha
        ],
        soroban_sdk::vec![
            e,
            beta.clone(),
            beta,
            gamma.clone(),
            gamma,
            delta.clone(),
            delta
        ],
    );
    Ok(())
}

pub fn register(e: &Env, vk: Bytes) -> Result<BytesN<32>, Error> {
    let admin = migrate::authorize_admin(e, Error::Unauthorized)?;
    validate_vk(e, &vk)?;
    let id = e.crypto().sha256(&vk).to_bytes();
    let key = Key::ZkVk(id.clone());
    let store = e.storage().persistent();
    if let Some(existing) = store.get::<_, Bytes>(&key) {
        if existing != vk {
            return Err(Error::ZkVkNotFound);
        }
    } else {
        store.set(&key, &vk);
        ZkVkRegistered {
            vk_id: id.clone(),
            size: VK_SIZE,
        }
        .publish(e);
    }
    if let FleetAdmin::Council(_, _, count) = admin {
        let fleet = migrate::members(e);
        if fleet.len() != count {
            return Err(Error::MigrationInvariantFailed);
        }
        for member in fleet.iter() {
            if CheckoutClient::new(e, &member).register_zk_vk(&vk) != id {
                return Err(Error::MigrationInvariantFailed);
            }
        }
    }
    Ok(id)
}

#[cfg(not(feature = "plonk"))]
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
        if raw.to_array() >= BN254_FR_MODULUS_BE {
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
    #[cfg(feature = "mpc")]
    crate::mpc::require_active(e, &part(b, 4))?;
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
