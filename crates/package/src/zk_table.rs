//! ZKPF and ZKPL. Big-endian raw identifiers, nine canonical Fr inputs and
//! uncompressed Groth16 A/B/C or nine PLONK points and six evaluations. CONF is bounded separately.
use crate::{confidential, limits};
pub const SIZE: usize = 4 + 5 * 32 + 9 * 32 + 256;
pub const PLONK_SIZE: usize = 452 + 768;
pub fn wire_size(data: &[u8]) -> Option<usize> {
    match data.get(..4)? {
        b"ZKPF" => Some(SIZE),
        b"ZKPL" => Some(PLONK_SIZE),
        _ => None,
    }
}
pub const MAX_FILE: usize = limits::ZKPF_MAX + confidential::MAX_FILE;
pub struct Section<'a> {
    pub vk: &'a [u8],
    pub binding: &'a [u8],
    pub signals: &'a [u8],
    pub proof: &'a [u8],
}
impl<'a> Section<'a> {
    pub fn decode(data: &'a [u8]) -> Option<Self> {
        if data.len() != wire_size(data)? || data.len() > limits::ZKPF_MAX {
            return None;
        }
        Some(Self {
            vk: &data[4..36],
            binding: &data[36..164],
            signals: &data[164..452],
            proof: &data[452..],
        })
    }
    pub fn encode(&self) -> Option<Vec<u8>> {
        if (self.vk.len(), self.binding.len(), self.signals.len()) != (32, 128, 288) {
            return None;
        }
        Some(
            [
                match self.proof.len() {
                    256 => b"ZKPF".as_slice(),
                    768 => b"ZKPL".as_slice(),
                    _ => return None,
                },
                self.vk,
                self.binding,
                self.signals,
                self.proof,
            ]
            .concat(),
        )
    }
}
