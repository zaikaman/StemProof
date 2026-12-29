use super::*;
use ark_ff::Field;
use sha3::{Digest as _, Keccak256};
#[path = "../../../circuits/private-terms/plonk/verifier.rs"]
mod verifier;
pub(super) use verifier::VK;

struct Native;
impl verifier::Backend for Native {
    type F = Fr;
    fn scalar(&self, raw: [u8; 32]) -> Fr {
        Fr::from_be_bytes_mod_order(&raw)
    }
    fn encode(&self, x: &Fr) -> [u8; 32] {
        x.into_bigint().to_bytes_be().try_into().unwrap()
    }
    fn keccak(&self, parts: &[&[u8]]) -> [u8; 32] {
        let mut hash = Keccak256::new();
        for bytes in parts {
            hash.update(bytes);
        }
        hash.finalize().into()
    }
    fn inverse(&self, x: Fr) -> Fr {
        x.inverse().expect("nonzero Lagrange denominator")
    }
    fn pow(&self, x: &Fr, exponent: u64) -> Fr {
        x.pow([exponent])
    }
}

pub(super) fn pairing(s: &Section) -> Option<()> {
    if !verifier::canonical(&Native, s.signals, s.proof) {
        return None;
    }
    let (coeffs, u) = verifier::coefficients(&Native, s.signals, s.proof)?;
    let mut sum = G1Affine::generator() * coeffs[17];
    for (raw, coeff) in verifier::bases(s.proof).zip(coeffs) {
        sum += g1(raw)? * coeff;
    }
    let a = g1(&s.proof[448..])?.into_group() + g1(&s.proof[512..])? * u;
    Bn254::multi_pairing(
        [-a.into_affine(), sum.into_affine()],
        [g2(&VK[512..])?, g2(&VK[640..])?],
    )
    .is_zero()
    .then_some(())
}

#[test]
fn plonk_wire_and_transcript() {
    let sample = include_bytes!("../../../circuits/private-terms/plonk/sample.zkpf");
    let s = Section::decode(sample).unwrap();
    assert_eq!(s.encode().unwrap(), sample);
    assert_eq!(s.vk, &Sha256::digest(VK)[..]);
    assert!(pairing(&s).is_some());
    for i in (164..1220).step_by(32) {
        let mut bad = *sample;
        bad[i + 31] ^= 1;
        assert!(pairing(&Section::decode(&bad).unwrap()).is_none());
    }
    for i in [164, 452, 1028] {
        let mut bad = *sample;
        bad[i..i + 32].fill(0xff);
        assert!(pairing(&Section::decode(&bad).unwrap()).is_none());
    }
    let mut bad = *sample;
    bad[..4].copy_from_slice(b"ZKPF");
    assert!(Section::decode(&bad).is_none());
    assert!(Section::decode(&sample[..708]).is_none());
}
