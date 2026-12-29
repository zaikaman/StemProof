use super::*;
use soroban_sdk::{
    Bytes,
    crypto::bn254::{Bn254Fr as Fr, Bn254G1Affine as G1, Bn254G2Affine as G2},
};
#[path = "../../../circuits/private-terms/plonk/verifier.rs"]
mod verifier;
use verifier::{Backend, VK};

pub(super) const SIZE: u32 = 1220;
const INVALID: Error = Error::ZkInputMismatch;
struct Host<'a>(&'a Env);
impl Backend for Host<'_> {
    type F = Fr;
    fn scalar(&self, raw: [u8; 32]) -> Fr {
        Fr::from_bytes(BytesN::from_array(self.0, &raw))
    }
    fn encode(&self, x: &Fr) -> [u8; 32] {
        x.to_bytes().to_array()
    }
    fn keccak(&self, parts: &[&[u8]]) -> [u8; 32] {
        let mut buf = Bytes::new(self.0);
        for part in parts {
            buf.extend_from_slice(part);
        }
        self.0.crypto().keccak256(&buf).to_bytes().to_array()
    }
    fn inverse(&self, x: Fr) -> Fr {
        x.inv()
    }
    fn pow(&self, x: &Fr, exponent: u64) -> Fr {
        x.pow(exponent)
    }
}

// Even both administrators together can only register this build's public key.
pub(super) fn validate_vk(e: &Env, vk: &Bytes) -> Result<(), Error> {
    if *vk != Bytes::from_slice(e, VK) {
        return Err(Error::ZkVkNotFound);
    }
    Ok(())
}

pub(super) fn pairing(e: &Env, b: &Bytes) -> Result<(), Error> {
    if b.len() != SIZE || b.slice(..4) != Bytes::from_slice(e, b"ZKPL") {
        return Err(INVALID);
    }
    let id: BytesN<32> = b.slice(4..36).try_into().unwrap();
    let vk: Bytes = e
        .storage()
        .persistent()
        .get(&Key::ZkVk(id.clone()))
        .ok_or(Error::ZkVkNotFound)?;
    validate_vk(e, &vk)?;
    if e.crypto().sha256(&vk).to_bytes() != id {
        return Err(Error::ZkVkNotFound);
    }
    let mut buf = [0; 1056];
    b.slice(164..).copy_into_slice(&mut buf);
    let (inputs, proof) = buf.split_at(288);
    let host = Host(e);
    if !verifier::canonical(&host, inputs, proof) {
        return Err(INVALID);
    }
    let bn = e.crypto().bn254();
    let mut points = Vec::new(e);
    for bytes in verifier::bases(proof) {
        let p = G1::from_bytes(BytesN::from_array(e, bytes.try_into().unwrap()));
        if bytes == [0; 64] || !bn.g1_is_on_curve(&p) {
            return Err(Error::ZkProofInvalid);
        }
        points.push_back(p);
    }
    let mut generator = [0; 64];
    generator[31] = 1;
    generator[63] = 2;
    points.push_back(G1::from_bytes(BytesN::from_array(e, &generator)));
    let (coeffs, u) = verifier::coefficients(&host, inputs, proof).ok_or(Error::ZkProofInvalid)?;
    let a = points.get_unchecked(15) + points.get_unchecked(16) * u;
    let combined = bn.g1_msm(points, Vec::from_array(e, coeffs));
    let g2 = |offset: usize| {
        G2::from_bytes(BytesN::from_array(
            e,
            VK[offset..offset + 128].try_into().unwrap(),
        ))
    };
    if !bn.pairing_check(
        soroban_sdk::vec![e, -a, combined],
        soroban_sdk::vec![e, g2(512), g2(640)],
    ) {
        return Err(Error::ZkProofInvalid);
    }
    Ok(())
}

// Proof-only diagnostic. Checkout separately authenticates the signed order,
// current token transfer, agreement, flags and validity period.
pub(super) fn diagnostic(e: &Env, b: &Bytes) -> Result<BytesN<32>, Error> {
    if b.len() != SIZE
        || b.slice(36..68) != *e.ledger().network_id().as_bytes()
        || b.slice(68..100) != *hash::contract_id(&e.current_contract_address())?.as_bytes()
    {
        return Err(INVALID);
    }
    let context = e.crypto().sha256(&b.slice(36..164)).to_bytes();
    for i in [0, 1] {
        let start = 228 + 32 * i;
        if b.slice(start..start + 16) != Bytes::from_slice(e, &[0; 16])
            || b.slice(start + 16..start + 32) != context.as_bytes().slice(16 * i..16 * i + 16)
        {
            return Err(INVALID);
        }
    }
    pairing(e, b)?;
    Ok(e.crypto().sha256(b).to_bytes())
}

#[cfg(test)]
#[test]
fn plonk_checkout() {
    let receipt = &include_bytes!("../../../fixtures/compliance/checkout.stpf")[708..];
    let sample = include_bytes!("../../../circuits/private-terms/plonk/sample.zkpf");
    test_confidential::replay(receipt, Some(sample));
    if let Some(path) = std::env::var_os("PLONK_WASM") {
        let wasm = std::fs::read(path).unwrap();
        let fresh = std::fs::read(std::env::var_os("PLONK_SAMPLE").unwrap()).unwrap();
        test_confidential::replay_with_contract(receipt, Some(&fresh), Some((&wasm, VK, &[])));
    }
}
