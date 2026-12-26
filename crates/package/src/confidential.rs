//! Standalone confidential settlement sidecar. The CONF table contains the
//! public order and OpenZeppelin TransferData. The independent Externalize
//! certificate follows under the usual PROOF budget. No key in public data.
use crate::limits;
pub const MAX_FILE: usize = limits::CONF_MAX + limits::PROOF;
const HEADER: usize = 20;
#[derive(Debug)]
pub struct Section<'a> {
    pub order: &'a [u8],
    pub transfer: &'a [u8],
    pub proof: &'a [u8],
}
impl<'a> Section<'a> {
    fn check(a: usize, b: usize, c: usize) -> Result<(), &'static str> {
        if a == 0
            || b == 0
            || c == 0
            || a > limits::RECORD
            || b > limits::CONF_MAX - HEADER - a
            || c > limits::PROOF
        {
            return Err("LIMIT");
        }
        Ok(())
    }
    pub fn decode(data: &'a [u8]) -> Result<Self, &'static str> {
        if data.len() < HEADER || &data[..8] != b"CONF\0\0\0\x01" {
            return Err("INVALID_RECORD");
        }
        let size = |i: usize| u32::from_be_bytes(data[i..i + 4].try_into().unwrap()) as usize;
        let (a, b, c) = (size(8), size(12), size(16));
        Self::check(a, b, c)?;
        if data.len() != HEADER + a + b + c {
            return Err("INVALID_RECORD");
        }
        let (order, rest) = data[HEADER..].split_at(a);
        let (transfer, proof) = rest.split_at(b);
        Ok(Self {
            order,
            transfer,
            proof,
        })
    }
    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        Self::check(self.order.len(), self.transfer.len(), self.proof.len())?;
        let mut bytes = b"CONF\0\0\0\x01".to_vec();
        for field in [self.order, self.transfer, self.proof] {
            bytes.extend((field.len() as u32).to_be_bytes())
        }
        for field in [self.order, self.transfer, self.proof] {
            bytes.extend(field)
        }
        Ok(bytes)
    }
}
