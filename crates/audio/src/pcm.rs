use sha2::{Digest, Sha256};
pub const MAX: usize = 5_760_000;
#[derive(Clone, Copy, Debug)]
pub struct Pcm<'a, const CHANNELS: usize>(&'a [u8]);
pub fn mono(bytes: &[u8], rate: u32, channels: u16) -> Result<Pcm<'_, 1>, &'static str> {
    if rate != 48000 || channels != 1 {
        return Err("FORMAT");
    }
    Pcm::new(bytes)
}
pub fn stereo(bytes: &[u8]) -> Result<Pcm<'_, 2>, &'static str> {
    Pcm::new(bytes)
}
impl<'a, const C: usize> Pcm<'a, C> {
    fn new(bytes: &'a [u8]) -> Result<Self, &'static str> {
        if bytes.is_empty() || !bytes.len().is_multiple_of(2 * C) || bytes.len() > MAX * 2 * C {
            return Err("PCM_LENGTH");
        }
        Ok(Self(bytes))
    }
    pub fn bytes(self) -> &'a [u8] {
        self.0
    }
    pub fn frames(self) -> u32 {
        (self.0.len() / (2 * C)) as u32
    }
    pub fn digest(self) -> [u8; 32] {
        let mut h = Sha256::new();
        if C == 1 {
            h.update(b"StemProof/v2/mono48\0")
        } else {
            h.update(b"StemProof/v2/stereo48\0")
        }
        h.update(self.frames().to_be_bytes());
        h.update(self.0);
        h.finalize().into()
    }
}
impl Pcm<'_, 1> {
    pub fn sample(self, i: u32) -> Option<i16> {
        if i >= self.frames() {
            return None;
        }
        let j = i as usize * 2;
        Some(i16::from_le_bytes([self.0[j], self.0[j + 1]]))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commercial_lengths_are_exact_for_sources_and_masters() {
        assert_eq!(MAX, 120 * 48_000);
        let bytes = vec![0; (MAX + 1) * 4];
        for frames in [60 * 48_000, MAX] {
            assert_eq!(
                mono(&bytes[..frames * 2], 48000, 1).unwrap().frames() as usize,
                frames
            );
            assert_eq!(
                stereo(&bytes[..frames * 4]).unwrap().frames() as usize,
                frames
            );
        }
        assert_eq!(
            mono(&bytes[..(MAX + 1) * 2], 48000, 1).unwrap_err(),
            "PCM_LENGTH"
        );
        assert_eq!(stereo(&bytes).unwrap_err(), "PCM_LENGTH");
    }
}
