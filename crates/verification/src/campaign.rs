use serde::Deserialize;
use stemproof_audio::recipe::Recipe;
use stemproof_package::{grant, manifest::Manifest, scalars::*};
#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Brief {
    schema: String,
    pub campaign_id: Hash,
    pub recipient_id: Hash,
    pub label: String,
    pub use_code: u8,
    pub use_at: Decimal,
}
impl Brief {
    pub fn decode(raw: &[u8]) -> Result<Self, &'static str> {
        if raw.len() > 131072 {
            return Err("LIMIT");
        }
        let b: Self = stemproof_package::scalars::record(raw).map_err(|_| "BAD_BRIEF")?;
        if b.schema != "stemproof/brief/1"
            || b.use_code != 1
            || b.label.trim().is_empty()
            || b.label.chars().count() > 120
            || b.label.chars().any(char::is_control)
        {
            return Err("BAD_BRIEF");
        }
        Ok(b)
    }
}
pub fn scope(m: &Manifest, brief: Option<&Brief>, frames: [u32; 3]) -> Result<(), &'static str> {
    grant::validate(&m.purchase, &m.private_terms)?;
    if !m.edition.matches_initial(&m.private_terms) {
        return Err("ARRANGEMENT_MISMATCH");
    }
    let r = Recipe::parse(&m.edition.recipe.0)?;
    r.validate(frames)?;
    for ((terms, t), n) in m.private_terms.iter().zip(r.tracks).zip(frames) {
        if m.edition.editor != terms.editor {
            return Err("WRONG_EDITOR");
        }
        let mut required = 3;
        if t.from != 0 || t.to != n {
            required |= 4
        }
        if t.start != 0 {
            required |= 8
        }
        if t.gain != 65536 {
            required |= 16
        }
        if t.mute || t.gain == 0 {
            required |= 32
        }
        if r.kind == 1 {
            required |= 64
        }
        if terms.flags & required != required {
            return Err("PERMISSION_DENIED");
        }
    }
    let b = brief.ok_or("NO_BRIEF")?;
    for t in &m.private_terms {
        if b.campaign_id != t.campaign_id {
            return Err("CAMPAIGN_MISMATCH");
        }
        if b.recipient_id != t.recipient_id {
            return Err("RECIPIENT_MISMATCH");
        }
        if b.use_code != t.use_code || !(t.valid_from.0..t.valid_until.0).contains(&b.use_at.0) {
            return Err("OUT_OF_SCOPE");
        }
    }
    if m.private_terms.iter().any(|t| t.flags & 128 != 0) {
        return Err("REVIEW_TERMS");
    }
    Ok(())
}
