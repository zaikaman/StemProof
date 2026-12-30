//! A listening WAV and a private v3 sidecar. All variable fields are bounded
//! before copying. Initial arrangements are committed once by digest per grant.
use crate::{
    digest,
    grant::{self, LicenseOrder, Terms},
    limits,
    scalars::*,
    signatures,
};
use serde::{Deserialize, Serialize};
use stemproof_audio::arrangement::{
    Arrangement, MAX_RECIPE, MAX_SOURCE_BYTES, MAX_SOURCES, Source,
};

pub const MAX_PACKED: usize = 1 + 5 * MAX_SOURCES + MAX_SOURCE_BYTES;
pub const MAX_SIDECAR: usize = 14 + limits::RECORD + MAX_PACKED + limits::PROOF;
const MAGIC: &[u8] = b"STPF\x02";
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub schema: String,
    pub purchase: LicenseOrder,
    pub private_terms: Vec<Terms<32>>,
    pub edition: Edition,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pq: Option<crate::pq_tables::PqManifestRef>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct EditionEvidence {
    pub public_key: Fixed<1312>,
    pub wallet_pq_binding_sig: Fixed<64>,
    pub pq_sig: Fixed<2420>,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edition {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hybrid: Option<Box<EditionEvidence>>,
    pub transaction_hash: Hash,
    pub editor: Hash,
    pub recipe: String,
    pub master_digest: Hash,
    pub signature: Fixed<64>,
}
impl Manifest {
    pub fn recipe(&self) -> Result<Arrangement, &'static str> {
        if self.schema
            != if self.purchase.asset.is_some() {
                "stemproof/manifest/4"
            } else {
                "stemproof/manifest/3"
            }
            || self.edition.recipe.len() > 2 * MAX_RECIPE
            || self.edition.recipe.bytes().any(|b| b.is_ascii_uppercase())
        {
            return Err("BAD_MANIFEST");
        }
        let recipe =
            Arrangement::parse(&hex::decode(&self.edition.recipe).map_err(|_| "BAD_RECIPE")?)?;
        if recipe.sources as usize != self.purchase.items.len()
            || self.private_terms.len() != self.purchase.items.len()
        {
            return Err("SOURCE_COUNT");
        }
        Ok(recipe)
    }
    pub fn edition_digest(&self) -> Result<Hash, &'static str> {
        Ok(digest::versioned(
            true,
            "edition",
            &[
                &digest::order(&self.purchase).0,
                &self.edition.transaction_hash.0,
                &self.edition.editor.0,
                &self.recipe()?.encode()?,
                &self.edition.master_digest.0,
            ],
        ))
    }
    pub fn validate(&self, sources: &[Source<'_>]) -> Result<(), &'static str> {
        let p = &self.purchase;
        grant::public(p)?;
        let recipe = self.recipe()?;
        let required =
            recipe.required_flags(&sources.iter().map(|s| s.frames()).collect::<Vec<_>>())?;
        let locked = self.private_terms.iter().any(|t| t.flags & 64 == 0);
        let commitment = if locked {
            if recipe.kind != 0 {
                return Err("ARRANGEMENT_MISMATCH");
            }
            Some(digest::versioned(true, "arrangement", &[&recipe.encode()?]))
        } else {
            None
        };
        for (i, (t, x)) in self.private_terms.iter().zip(&p.items).enumerate() {
            if sources[i].digest != x.source.0 {
                return Err("SOURCE_MISMATCH");
            }
            // A private recut grant is independent of other recordings. Any
            // recording prohibiting recuts still locks the entire arrangement.
            let expected = if x.allowed_flags & 1024 != 0 && t.flags & 64 != 0 {
                None
            } else {
                commitment
            };
            if t.initial_recipe != expected {
                return Err("ARRANGEMENT_MISMATCH");
            }
            if t.editor != self.edition.editor {
                return Err("WRONG_EDITOR");
            }
            if t.flags != x.granted_flags
                || t.use_code != x.use_code
                || t.valid_from.0 < x.valid_from.0
                || t.valid_until.0 > x.valid_until.0
                || t.valid_from.0 >= t.valid_until.0
                || !(1..=limits::AGREEMENT).contains(&t.agreement.len())
                || t.agreement
                    .chars()
                    .any(|c| c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
                || digest::agreement(&t.agreement) != x.agreement_digest
                || digest::terms_for(t, true) != x.terms
            {
                return Err("TERMS_CHANGED");
            }
            if (required[i] | 3) & !t.flags != 0 {
                return Err("PERMISSION_DENIED");
            }
            if t.flags & 128 != 0 {
                return Err("REVIEW_TERMS");
            }
        }
        signatures::verify_standing_grants(p).map_err(|_| "BAD_GRANT")?;
        let ed = &self.edition;
        let d = self.edition_digest()?;
        if let Some(evidence) = &ed.hybrid {
            use crate::pq_tables::{CTX_EDITION, PqKeyEntry};
            if p.asset.is_none() || self.pq.is_some() {
                return Err("BAD_EDITION_SIGNATURE");
            }
            let key_id = PqKeyEntry::compute_key_id(&evidence.public_key.0);
            let binding = signatures::wallet_pq_bind_message(
                &p.network_id.0,
                &p.checkout.0,
                &ed.editor.0,
                &key_id,
            );
            signatures::verify(ed.editor, binding, evidence.wallet_pq_binding_sig)
                .map_err(|_| "BAD_EDITION_SIGNATURE")?;
            signatures::verify_ml_dsa_44(
                &evidence.public_key.0,
                &d.0,
                &evidence.pq_sig.0,
                CTX_EDITION,
            )
            .map_err(|_| "BAD_EDITION_SIGNATURE")?;
        }
        signatures::verify(ed.editor, d, ed.signature)
            .or_else(|_| {
                signatures::verify(
                    ed.editor,
                    signatures::wallet_message(d, "sign edition"),
                    ed.signature,
                )
            })
            .map_err(|_| "BAD_EDITION_SIGNATURE")
    }
}
fn take<'a>(rest: &mut &'a [u8], n: usize) -> Result<&'a [u8], &'static str> {
    let (field, tail) = rest.split_at_checked(n).ok_or("TRUNCATED")?;
    *rest = tail;
    Ok(field)
}
fn field<'a>(rest: &mut &'a [u8], max: usize) -> Result<&'a [u8], &'static str> {
    let n = u32::from_le_bytes(take(rest, 4)?.try_into().unwrap()) as usize;
    if n > max {
        return Err("FIELD_LIMIT");
    }
    take(rest, n)
}
fn unpack<'a>(rest: &mut &'a [u8]) -> Result<Vec<Source<'a>>, &'static str> {
    let n = take(rest, 1)?[0] as usize;
    if !(1..=MAX_SOURCES).contains(&n) {
        return Err("SOURCE_COUNT");
    }
    let mut budget = MAX_SOURCE_BYTES;
    let mut sources = Vec::with_capacity(n);
    for _ in 0..n {
        let channels = take(rest, 1)?[0];
        let bytes = field(rest, budget)?;
        budget -= bytes.len();
        let s = Source::new(bytes, channels)?;
        if sources.iter().any(|x: &Source| x.digest == s.digest) {
            return Err("DUPLICATE_SOURCE");
        }
        sources.push(s);
    }
    Ok(sources)
}
pub fn unpack_sources(mut b: &[u8]) -> Result<Vec<Source<'_>>, &'static str> {
    let sources = unpack(&mut b)?;
    if !b.is_empty() {
        return Err("TRAILING_DATA");
    }
    Ok(sources)
}

/// Fast header-only master digest extraction for v1/v2 `Evidence` or v3/v4 `Sidecar`.
/// Used for content-addressed sidecar vault lookup; never substitutes for full verification.
pub fn peek_master_digest(raw: &[u8]) -> Result<Hash, &'static str> {
    if raw.starts_with(MAGIC) {
        let mut rest = &raw[MAGIC.len()..];
        let manifest: Manifest = record(field(&mut rest, limits::RECORD)?)?;
        return Ok(manifest.edition.master_digest);
    }
    if raw.starts_with(b"STPF\x01\0") {
        let mut rest = &raw[6..];
        let m_bytes = field(&mut rest, limits::RECORD)?;
        let manifest = crate::manifest::Manifest::decode(m_bytes)?;
        return Ok(manifest.edition.master_digest);
    }
    Err("BAD_STPF")
}
pub struct Sidecar<'a> {
    pub manifest: Manifest,
    pub sources: Vec<Source<'a>>,
    pub proof: &'a [u8],
    pub trailer: &'a [u8],
}
impl<'a> Sidecar<'a> {
    pub fn decode(b: &'a [u8]) -> Result<Self, &'static str> {
        if b.len() > MAX_SIDECAR {
            return Err("FIELD_LIMIT");
        }
        let mut rest = b.strip_prefix(MAGIC).ok_or("BAD_STPF")?;
        let manifest: Manifest = record(field(&mut rest, limits::RECORD)?)?;
        manifest.recipe()?;
        let sources = unpack(&mut rest)?;
        let proof = field(&mut rest, limits::PROOF)?;
        if !rest.is_empty() && !rest.starts_with(b"PQKG") && !rest.starts_with(b"PQSG") {
            return Err("TRAILING_DATA");
        }
        if proof.is_empty() {
            return Err("PROOF_INCOMPLETE");
        }
        manifest.validate(&sources)?;
        Ok(Self {
            manifest,
            sources,
            proof,
            trailer: rest,
        })
    }
    pub fn encode(manifest: &[u8], packed: &[u8], proof: &[u8]) -> Result<Vec<u8>, &'static str> {
        if manifest.len() > limits::RECORD
            || packed.len() > MAX_PACKED
            || proof.len() > limits::PROOF
        {
            return Err("FIELD_LIMIT");
        }
        let b = [
            MAGIC,
            &(manifest.len() as u32).to_le_bytes(),
            manifest,
            packed,
            &(proof.len() as u32).to_le_bytes(),
            proof,
        ]
        .concat();
        Sidecar::decode(&b)?;
        Ok(b)
    }
}
