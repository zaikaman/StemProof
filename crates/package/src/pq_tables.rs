//! Bounded binary PQKG / PQSG evidence tables for hybrid Ed25519 + ML-DSA-44.
//! Raw ML-DSA-44 public keys (1,312 B) and signatures (2,420 B) live here so
//! JSON manifests stay compact under `limits::RECORD` (128 KiB).

use crate::{limits, scalars::Fixed};
use sha2::{Digest, Sha256};

pub const TAG_PQKG: &[u8; 4] = b"PQKG";
pub const TAG_PQSG: &[u8; 4] = b"PQSG";
pub const ALG_ML_DSA_44: u8 = 1;

pub const CTX_PQ_KEY_POP: &[u8] = b"StemProof/v4/pq_key_pop";
pub const CTX_STANDING_GRANT: &[u8] = b"StemProof/v4/standing_grant";
pub const CTX_PRIVATE_GRANT: &[u8] = b"StemProof/v4/private_grant";
pub const CTX_EDITION: &[u8] = b"StemProof/v4/edition";

pub const CTX_ID_STANDING_GRANT: u8 = 1;
pub const CTX_ID_PRIVATE_GRANT: u8 = 2;
pub const CTX_ID_EDITION: u8 = 3;

pub const SIG_KIND_GRANT: u8 = 1;
pub const SIG_KIND_EDITION: u8 = 2;

const PQKG_ENTRY_LEN: usize = 32 + 32 + 1 + limits::PQ_KEY_BYTES + 64 + limits::PQ_SIG_BYTES;
const PQSG_ENTRY_LEN: usize = 4 + limits::PQ_SIG_BYTES;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PqKeyEntry {
    pub pq_key_id: [u8; 32],
    pub owner: [u8; 32],
    pub alg_id: u8,
    pub pubkey: [u8; limits::PQ_KEY_BYTES],
    pub wallet_binding_sig: [u8; 64],
    pub pop_sig: [u8; limits::PQ_SIG_BYTES],
}

impl PqKeyEntry {
    pub fn compute_key_id(pubkey: &[u8; limits::PQ_KEY_BYTES]) -> [u8; 32] {
        Sha256::digest(pubkey).into()
    }

    pub fn validate_id(&self) -> Result<(), &'static str> {
        if self.alg_id != ALG_ML_DSA_44 {
            return Err("UNSUPPORTED_PQ_ALG");
        }
        if Self::compute_key_id(&self.pubkey) != self.pq_key_id {
            return Err("PQ_KEY_MISMATCH");
        }
        Ok(())
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PqSigEntry {
    pub kind: u8,
    pub slot_or_edition: u8,
    pub pq_key_index: u8,
    pub context_id: u8,
    pub sig: [u8; limits::PQ_SIG_BYTES],
}

impl PqSigEntry {
    pub fn context_bytes(&self) -> Result<&'static [u8], &'static str> {
        match self.context_id {
            CTX_ID_STANDING_GRANT => Ok(CTX_STANDING_GRANT),
            CTX_ID_PRIVATE_GRANT => Ok(CTX_PRIVATE_GRANT),
            CTX_ID_EDITION => Ok(CTX_EDITION),
            _ => Err("BAD_PQ_CONTEXT"),
        }
    }

    pub fn sig_sha256(&self) -> Fixed<32> {
        Fixed(Sha256::digest(self.sig).into())
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PqKeyTable {
    pub entries: Vec<PqKeyEntry>,
}

impl PqKeyTable {
    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        if self.entries.len() > limits::PQ_MAX_KEYS {
            return Err("FIELD_LIMIT");
        }
        let mut out = Vec::with_capacity(8 + self.entries.len() * PQKG_ENTRY_LEN);
        out.extend_from_slice(TAG_PQKG);
        out.push(self.entries.len() as u8);
        out.extend_from_slice(&[0u8; 3]);
        for (i, e) in self.entries.iter().enumerate() {
            e.validate_id()?;
            if self.entries[..i]
                .iter()
                .any(|p| p.pq_key_id == e.pq_key_id && p.owner == e.owner)
            {
                return Err("DUPLICATE_PQ_KEY");
            }
            out.extend_from_slice(&e.pq_key_id);
            out.extend_from_slice(&e.owner);
            out.push(e.alg_id);
            out.extend_from_slice(&e.pubkey);
            out.extend_from_slice(&e.wallet_binding_sig);
            out.extend_from_slice(&e.pop_sig);
        }
        Ok(out)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() > limits::PQKG_MAX {
            return Err("FIELD_LIMIT");
        }
        if bytes.len() < 8 || &bytes[..4] != TAG_PQKG {
            return Err("BAD_PQKG");
        }
        let count = bytes[4] as usize;
        if count > limits::PQ_MAX_KEYS || bytes[5..8] != [0, 0, 0] {
            return Err("BAD_PQKG");
        }
        let expected = 8 + count * PQKG_ENTRY_LEN;
        if bytes.len() != expected {
            return Err("BAD_PQKG");
        }
        let mut entries = Vec::with_capacity(count);
        let mut pos = 8;
        for i in 0..count {
            let pq_key_id: [u8; 32] = bytes[pos..pos + 32].try_into().unwrap();
            pos += 32;
            let owner: [u8; 32] = bytes[pos..pos + 32].try_into().unwrap();
            pos += 32;
            let alg_id = bytes[pos];
            pos += 1;
            let pubkey: [u8; limits::PQ_KEY_BYTES] =
                bytes[pos..pos + limits::PQ_KEY_BYTES].try_into().unwrap();
            pos += limits::PQ_KEY_BYTES;
            let wallet_binding_sig: [u8; 64] = bytes[pos..pos + 64].try_into().unwrap();
            pos += 64;
            let pop_sig: [u8; limits::PQ_SIG_BYTES] =
                bytes[pos..pos + limits::PQ_SIG_BYTES].try_into().unwrap();
            pos += limits::PQ_SIG_BYTES;
            let entry = PqKeyEntry {
                pq_key_id,
                owner,
                alg_id,
                pubkey,
                wallet_binding_sig,
                pop_sig,
            };
            entry.validate_id()?;
            if entries[..i]
                .iter()
                .any(|p: &PqKeyEntry| p.pq_key_id == entry.pq_key_id && p.owner == entry.owner)
            {
                return Err("DUPLICATE_PQ_KEY");
            }
            entries.push(entry);
        }
        Ok(Self { entries })
    }

    pub fn digest(&self) -> Result<Fixed<32>, &'static str> {
        Ok(Fixed(Sha256::digest(self.encode()?).into()))
    }
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct PqSigTable {
    pub entries: Vec<PqSigEntry>,
}

impl PqSigTable {
    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        if self.entries.len() > limits::PQ_MAX_SIGS {
            return Err("FIELD_LIMIT");
        }
        let mut out = Vec::with_capacity(8 + self.entries.len() * PQSG_ENTRY_LEN);
        out.extend_from_slice(TAG_PQSG);
        out.push(self.entries.len() as u8);
        out.extend_from_slice(&[0u8; 3]);
        for e in &self.entries {
            if !matches!(e.kind, SIG_KIND_GRANT | SIG_KIND_EDITION) {
                return Err("BAD_PQSG");
            }
            e.context_bytes()?;
            out.push(e.kind);
            out.push(e.slot_or_edition);
            out.push(e.pq_key_index);
            out.push(e.context_id);
            out.extend_from_slice(&e.sig);
        }
        Ok(out)
    }

    pub fn decode(bytes: &[u8]) -> Result<Self, &'static str> {
        if bytes.len() > limits::PQSG_MAX {
            return Err("FIELD_LIMIT");
        }
        if bytes.len() < 8 || &bytes[..4] != TAG_PQSG {
            return Err("BAD_PQSG");
        }
        let count = bytes[4] as usize;
        if count > limits::PQ_MAX_SIGS || bytes[5..8] != [0, 0, 0] {
            return Err("BAD_PQSG");
        }
        let expected = 8 + count * PQSG_ENTRY_LEN;
        if bytes.len() != expected {
            return Err("BAD_PQSG");
        }
        let mut entries = Vec::with_capacity(count);
        let mut pos = 8;
        for _ in 0..count {
            let kind = bytes[pos];
            let slot_or_edition = bytes[pos + 1];
            let pq_key_index = bytes[pos + 2];
            let context_id = bytes[pos + 3];
            pos += 4;
            let sig: [u8; limits::PQ_SIG_BYTES] =
                bytes[pos..pos + limits::PQ_SIG_BYTES].try_into().unwrap();
            pos += limits::PQ_SIG_BYTES;
            let entry = PqSigEntry {
                kind,
                slot_or_edition,
                pq_key_index,
                context_id,
                sig,
            };
            if !matches!(entry.kind, SIG_KIND_GRANT | SIG_KIND_EDITION) {
                return Err("BAD_PQSG");
            }
            entry.context_bytes()?;
            entries.push(entry);
        }
        Ok(Self { entries })
    }

    pub fn digest(&self) -> Result<Fixed<32>, &'static str> {
        Ok(Fixed(Sha256::digest(self.encode()?).into()))
    }
}

/// Optional compact pointer stored in JSON manifests pointing to binary PQKG/PQSG sections.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PqManifestRef {
    pub algorithm: String,
    pub pqkg_sha256: Fixed<32>,
    pub pqsg_sha256: Fixed<32>,
    #[serde(default)]
    pub grant_key_ids: Vec<Option<Fixed<32>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edition_key_id: Option<Fixed<32>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub edition_sig_sha256: Option<Fixed<32>>,
}

/// Encode tagged optional sections appended inside a `.stpf` sidecar trailer or WAV extension.
pub fn encode_section(tag: &[u8; 4], payload: &[u8]) -> Result<Vec<u8>, &'static str> {
    let max = match tag {
        TAG_PQKG => limits::PQKG_MAX,
        TAG_PQSG => limits::PQSG_MAX,
        _ => return Err("BAD_SECTION_TAG"),
    };
    if payload.len() > max {
        return Err("FIELD_LIMIT");
    }
    let mut out = Vec::with_capacity(8 + payload.len());
    out.extend_from_slice(tag);
    out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    out.extend_from_slice(payload);
    Ok(out)
}

/// Parse one or more tagged binary sections (`PQKG`, `PQSG`) from a trailing slice.
pub fn decode_sections(
    mut rest: &[u8],
) -> Result<(Option<PqKeyTable>, Option<PqSigTable>), &'static str> {
    let mut pqkg = None;
    let mut pqsg = None;
    while !rest.is_empty() {
        if rest.len() < 8 {
            return Err("TRUNCATED");
        }
        let tag: [u8; 4] = rest[..4].try_into().unwrap();
        let len = u32::from_le_bytes(rest[4..8].try_into().unwrap()) as usize;
        rest = &rest[8..];
        let (body, tail) = rest.split_at_checked(len).ok_or("TRUNCATED")?;
        rest = tail;
        match &tag {
            TAG_PQKG => {
                if pqkg.is_some() {
                    return Err("DUPLICATE_PQKG");
                }
                pqkg = Some(PqKeyTable::decode(body)?);
            }
            TAG_PQSG => {
                if pqsg.is_some() {
                    return Err("DUPLICATE_PQSG");
                }
                pqsg = Some(PqSigTable::decode(body)?);
            }
            _ => return Err("UNKNOWN_SECTION_TAG"),
        }
    }
    Ok((pqkg, pqsg))
}
