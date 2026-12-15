use crate::{evidence::Evidence, manifest::Manifest};
use stemproof_audio::pcm::mono;
/// Encode only the five v1 fields. The caller is responsible for authorizing handoff.
pub fn write(e: &Evidence<'_>) -> Result<Vec<u8>, &'static str> {
    let m = Manifest::decode(e.manifest)?;
    if e.proof.is_empty() {
        return Err("PROOF_INCOMPLETE");
    }
    for (source, item) in e.sources.iter().zip(m.purchase.items) {
        if mono(source, 48000, 1)?.digest() != item.source.0 {
            return Err("SOURCE_MISMATCH");
        }
    }
    e.encode()
}
