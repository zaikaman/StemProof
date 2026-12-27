use super::*;
use stemproof_audio::arrangement::*;
use stemproof_package::{
    grant::{LicenseOrder, Terms},
    multitrack::*,
    riff,
};

#[wasm_bindgen(js_name=arrangementLimits)]
pub fn limits() -> String {
    json!({"sources":MAX_SOURCES,"tracks":MAX_TRACKS,"clips":MAX_CLIPS,"bytes":MAX_SOURCE_BYTES,"frames":stemproof_audio::pcm::MAX,"unity":UNITY,"pan":PAN}).to_string()
}
#[wasm_bindgen(js_name=renderArrangement)]
pub fn render(recipe: &[u8], packed: &[u8]) -> Result<Vec<u8>, BindingError> {
    let r = Arrangement::parse(recipe)?;
    let sources = unpack_sources(packed)?;
    let (pcm, _) = r.render(&sources)?;
    Ok(riff::write(&pcm, None)?)
}
#[wasm_bindgen(js_name=arrangementInputs)]
pub fn inputs(recipe: &[u8], packed: &[u8]) -> Result<String, BindingError> {
    let r = Arrangement::parse(recipe)?;
    let sources = unpack_sources(packed)?;
    let lengths = sources.iter().map(|s| s.frames()).collect::<Vec<_>>();
    Ok(json!({"digests":sources.iter().map(|s|Fixed(s.digest)).collect::<Vec<_>>(),"flags":r.required_flags(&lengths)?,"commitment":digest::versioned(true,"arrangement",&[recipe])}).to_string())
}
#[wasm_bindgen(js_name=licenseOrderDigest)]
pub fn order(raw: &[u8]) -> Result<Vec<u8>, BindingError> {
    let p: LicenseOrder = record(raw)?;
    grant::public(&p)?;
    signatures::verify_standing_grants(&p).map_err(|_| "BAD_GRANT")?;
    Ok(digest::order(&p).0.to_vec())
}

#[wasm_bindgen(js_name=privateGrantDigest)]
pub fn private_digest(raw: &[u8]) -> Result<Vec<u8>, BindingError> {
    let mut p: LicenseOrder = record(raw)?;
    // A private grant is digested before its signature exists. Validate its
    // unsigned shape, then include the key ID in the digest being signed.
    let pending = p.items.first_mut().and_then(|x| {
        if x.pq_sig.is_none() && p.asset.is_some() {
            x.pq_key_id.take()
        } else {
            None
        }
    });
    grant::public(&p)?;
    if let Some(id) = pending {
        p.items[0].pq_key_id = Some(id);
    }
    if p.items.len() != 1 || p.items[0].allowed_flags & 1024 == 0 {
        return Err("INVALID_GRANT".into());
    }
    Ok(digest::private_grant(&p, &p.items[0]).0.to_vec())
}

fn recording(raw: &[u8]) -> Result<grant::RecordingGrant, BindingError> {
    let g: grant::RecordingGrant = record(raw)?;
    if g.min_price.0 == 0
        || g.allowed_flags > 1023
        || g.use_code != 1
        || g.valid_from.0 >= g.valid_until.0
    {
        return Err("INVALID_GRANT".into());
    }
    Ok(g)
}
#[wasm_bindgen(js_name=licenseGrantDigest)]
pub fn grant_digest(raw: &[u8]) -> Result<Vec<u8>, BindingError> {
    Ok(recording(raw)?.digest().0.to_vec())
}
#[wasm_bindgen(js_name=verifyLicenseGrant)]
pub fn verify_grant(raw: &[u8], sig: &[u8]) -> Result<bool, BindingError> {
    Ok(recording(raw)?.verify(fixed(sig)?).is_ok())
}
#[wasm_bindgen(js_name=verifyInlineLicenseGrant)]
pub fn verify_inline_grant(
    raw: &[u8],
    public_key: &[u8],
    binding: &[u8],
    signature: &[u8],
) -> Result<bool, BindingError> {
    Ok(recording(raw)?
        .verify_inline(
            &fixed(public_key)?,
            fixed(binding)?,
            &fixed(signature)?,
            None,
        )
        .is_ok())
}
#[wasm_bindgen(js_name=importRecording)]
pub fn import(bytes: &[u8]) -> Result<String, BindingError> {
    let (pcm, channels) = if let Ok(mono) = wav::source(bytes) {
        (mono.bytes(), 1)
    } else {
        let (pcm, extra) = riff::read(bytes)?;
        if extra.is_some() {
            return Err("PRIVATE_SOURCE".into());
        }
        (pcm, 2)
    };
    let src = Source::new(pcm, channels)?;
    Ok(json!({"digest":Fixed(src.digest),"channels":channels,"frames":src.frames(),"offset":pcm.as_ptr() as usize-bytes.as_ptr() as usize}).to_string())
}
#[wasm_bindgen(js_name=licenseTermsDigest)]
pub fn terms(raw: &[u8]) -> Result<Vec<u8>, BindingError> {
    let t: Terms<32> = record(raw)?;
    Ok(digest::terms_for(&t, true).0.to_vec())
}
#[wasm_bindgen(js_name=arrangementEditionDigest)]
pub fn edition(raw: &[u8]) -> Result<Vec<u8>, BindingError> {
    let m: stemproof_package::multitrack::Manifest = record(raw)?;
    Ok(m.edition_digest()?.0.to_vec())
}
#[wasm_bindgen(js_name=arrangementSidecar)]
pub fn sidecar(raw: &[u8], packed: &[u8], proof: &[u8]) -> Result<Vec<u8>, BindingError> {
    Ok(Sidecar::encode(raw, packed, proof)?)
}
#[wasm_bindgen(js_name=verifyArrangement)]
pub fn verify(
    wav: &[u8],
    backup: &[u8],
    brief: &[u8],
    policy: &[u8],
    validators: &[u8],
) -> Result<u32, BindingError> {
    Ok(stemproof_verification::multitrack::verify(
        wav, backup, brief, policy, validators,
    )?)
}

/// Return only the identifiers needed to bind a verified pair to a review.
#[wasm_bindgen(js_name=verifiedDelivery)]
pub fn verified_delivery(
    wav: &[u8],
    backup: &[u8],
    brief: &[u8],
    policy: &[u8],
    validators: &[u8],
) -> Result<String, BindingError> {
    let ledger = verify(wav, backup, brief, policy, validators)?;
    let manifest = Sidecar::decode(backup)?.manifest;
    Ok(json!({
        "ledger": ledger,
        "editionDigest": manifest.edition_digest()?,
        "orderDigest": digest::order(&manifest.purchase),
        "txHash": manifest.edition.transaction_hash,
        "recipe": manifest.edition.recipe,
        "orderId": manifest.purchase.order_id,
        "payer": manifest.purchase.payer,
    })
    .to_string())
}
