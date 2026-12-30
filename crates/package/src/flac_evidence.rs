//! FLAC container evidence embedding and extraction using RFC 9639 `APPLICATION` (`stpf`) blocks.

use crate::limits;
use stemproof_audio::flac;

/// Read embedded `stpf` evidence from a FLAC container, enforcing StemProof size bounds.
pub fn read(flac_bytes: &[u8]) -> Result<Option<Vec<u8>>, &'static str> {
    let evidence = flac::read_evidence(flac_bytes)?;
    if let Some(ref raw) = evidence
        && raw.len() > crate::multitrack::MAX_SIDECAR
    {
        return Err("BAD_EVIDENCE");
    }
    Ok(evidence)
}

/// Embed (or replace) validated `stpf` evidence inside a FLAC container without re-encoding audio.
pub fn write(flac_bytes: &[u8], evidence: &[u8]) -> Result<Vec<u8>, &'static str> {
    if evidence.is_empty() || evidence.len() > crate::multitrack::MAX_SIDECAR {
        return Err("BAD_EVIDENCE");
    }
    let valid_v1 = evidence.starts_with(b"STPF\x01\0") && evidence.len() <= limits::EVIDENCE;
    let valid_v2 = evidence.starts_with(b"STPF\x02");
    if !valid_v1 && !valid_v2 {
        return Err("BAD_STPF");
    }
    flac::write_with_evidence(flac_bytes, evidence)
}
