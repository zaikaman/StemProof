//! ZKPF v1. Big-endian raw identifiers, nine canonical Fr inputs and
//! uncompressed Groth16 A/B/C (EIP-197 order). CONF is bounded separately.
use crate::{confidential, limits};
pub const SIZE: usize = 4 + 5 * 32 + 9 * 32 + 256;
pub const MAX_FILE: usize = limits::ZKPF_MAX + confidential::MAX_FILE;
pub struct Section<'a> {
    pub vk: &'a [u8],
    pub binding: &'a [u8],
    pub signals: &'a [u8],
    pub proof: &'a [u8],
}
impl<'a> Section<'a> {
    pub fn decode(data: &'a [u8]) -> Option<Self> {
        if data.len() != SIZE || data.len() > limits::ZKPF_MAX || &data[..4] != b"ZKPF" {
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
        if (
            self.vk.len(),
            self.binding.len(),
            self.signals.len(),
            self.proof.len(),
        ) != (32, 128, 288, 256)
        {
            return None;
        }
        Some(
            [
                b"ZKPF".as_slice(),
                self.vk,
                self.binding,
                self.signals,
                self.proof,
            ]
            .concat(),
        )
    }
}
