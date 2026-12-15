use crate::{evidence::Evidence, manifest::Manifest, riff, sidecar};
use stemproof_audio::pcm::stereo;
pub fn write(pcm: &[u8], e: &Evidence<'_>) -> Result<Vec<u8>, &'static str> {
    let master = stereo(pcm)?;
    let m = Manifest::decode(e.manifest)?;
    if master.digest() != m.edition.master_digest.0 {
        return Err("MASTER_MISMATCH");
    }
    let payload = sidecar::write(e)?;
    riff::write(pcm, Some(&payload))
}
