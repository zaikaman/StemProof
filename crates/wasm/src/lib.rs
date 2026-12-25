#![forbid(unsafe_code)]
mod audio;
mod delivery;
mod pq;
mod studio;

use serde_json::json;
use stemproof_package::{
    digest,
    grant::{self, Purchase},
    manifest::Manifest,
    scalars::{Fixed, record},
    signatures, wav,
};
use wasm_bindgen::prelude::*;

/// Failures of a binding's input contract. Failed and incomplete reviews are
/// ordinary review results, not exceptions.
#[wasm_bindgen]
pub struct BindingError {
    reason: &'static str,
}

#[wasm_bindgen]
impl BindingError {
    #[wasm_bindgen(getter)]
    pub fn code(&self) -> String {
        self.reason.to_string()
    }
}

impl From<&'static str> for BindingError {
    fn from(reason: &'static str) -> Self {
        Self { reason }
    }
}

fn fixed<const N: usize>(bytes: &[u8]) -> Result<Fixed<N>, BindingError> {
    Ok(Fixed(bytes.try_into().map_err(|_| "INVALID_LENGTH")?))
}

#[wasm_bindgen(js_name = verifySignature)]
pub fn verify_signature(
    key: &[u8],
    message: &[u8],
    signature: &[u8],
) -> Result<bool, BindingError> {
    Ok(signatures::verify(fixed(key)?, fixed(message)?, fixed(signature)?).is_ok())
}

#[wasm_bindgen(js_name = termsDigest)]
pub fn terms_digest(terms: &[u8]) -> Result<Vec<u8>, BindingError> {
    Ok(digest::terms(&record(terms)?).0.to_vec())
}

#[wasm_bindgen(js_name = orderDigest)]
pub fn order_digest(purchase: &[u8]) -> Result<Vec<u8>, BindingError> {
    let p: Purchase = record(purchase)?;
    grant::public(&p)?;
    Ok(digest::order(&p).0.to_vec())
}

#[wasm_bindgen(js_name=agreementDigest)]
pub fn agreement_digest(text: &str) -> Vec<u8> {
    digest::agreement(text).0.to_vec()
}
fn standing(raw: &[u8]) -> Result<grant::StandingGrantInput, BindingError> {
    let g: grant::StandingGrantInput = record(raw)?;
    if g.slot > 2
        || g.min_price.0 == 0
        || g.allowed_flags > 255
        || g.use_code != 1
        || g.valid_from.0 >= g.valid_until.0
    {
        return Err("INVALID_GRANT".into());
    }
    Ok(g)
}
#[wasm_bindgen(js_name=standingGrantDigest)]
pub fn standing_grant_digest(raw: &[u8]) -> Result<Vec<u8>, BindingError> {
    Ok(standing(raw)?.digest().0.to_vec())
}
#[wasm_bindgen(js_name=verifyStandingGrant)]
pub fn verify_standing_grant(raw: &[u8], sig: &[u8]) -> Result<bool, BindingError> {
    Ok(standing(raw)?.verify(fixed(sig)?).is_ok())
}
#[wasm_bindgen(js_name = editionDigest)]
pub fn edition_digest(manifest: &[u8]) -> Result<Vec<u8>, BindingError> {
    let m = Manifest::decode(manifest)?;
    Ok(m.edition.digest(&m.purchase).0.to_vec())
}

/// The caller can take a subarray of its original file at the validated
/// offset for frames * 2 bytes. No PCM travels back through JSON.
#[wasm_bindgen(js_name = importMono)]
pub fn import_mono(file: &[u8]) -> Result<String, BindingError> {
    let pcm = wav::source(file)?;
    let offset = pcm.bytes().as_ptr() as usize - file.as_ptr() as usize;
    Ok(json!({"frames":pcm.frames(), "offset":offset, "digest":Fixed(pcm.digest())}).to_string())
}

/// Return private text separately so callers never need to redact a public report.
#[wasm_bindgen]
pub fn review(
    wav: &[u8],
    backup: Option<Vec<u8>>,
    brief: &[u8],
    policy: &[u8],
    validators: &[u8],
) -> String {
    let report =
        stemproof_verification::review::review(wav, backup.as_deref(), brief, policy, validators);
    json!({"report":report,"manifest":report.manifest}).to_string()
}

/// Recipe and delivery permission checks only. Full campaign approval also
/// requires the independent scope, identity and payment checks in review.
#[wasm_bindgen]
pub fn permissions(
    manifest: &[u8],
    frames: &[u32],
    delivery: &str,
) -> Result<String, BindingError> {
    use stemproof_verification::permissions::{Delivery, check};

    let m = Manifest::decode(manifest)?;
    let frames: [u32; 3] = frames.try_into().map_err(|_| "INVALID_FRAMES")?;
    if frames
        .iter()
        .any(|&n| n == 0 || n > stemproof_audio::pcm::MAX as u32)
    {
        return Err("INVALID_FRAMES".into());
    }
    let mode = match delivery {
        "listening" => Delivery::Listening,
        "private" => Delivery::Private,
        "backup" => Delivery::Backup,
        _ => return Err("INVALID_DELIVERY".into()),
    };
    serde_json::to_string(&check(&m, frames, mode)).map_err(|_| "SERIALIZATION".into())
}
mod multitrack;

#[wasm_bindgen(js_name = verifyDecision)]
pub fn verify_decision(
    data: &[u8],
    keys: &[u8],
    audio: Option<Vec<u8>>,
) -> Result<String, JsValue> {
    stemproof_verification::approval::check(data, keys, audio.as_deref())
        .map(|v| v.to_string())
        .map_err(JsValue::from_str)
}
