use crate::BindingError;
use ml_dsa::{Keypair, MlDsa44, SigningKey};
use sha2::{Digest, Sha256};
use stemproof_package::{
    limits,
    pq_tables::{CTX_EDITION, CTX_PQ_KEY_POP, CTX_PRIVATE_GRANT, CTX_STANDING_GRANT},
    signatures::{pq_pop_message, verify_ml_dsa_44, wallet_pq_bind_message},
};
use wasm_bindgen::prelude::*;

fn allowed_context(ctx: &[u8]) -> Result<(), BindingError> {
    if matches!(
        ctx,
        CTX_PQ_KEY_POP | CTX_STANDING_GRANT | CTX_PRIVATE_GRANT | CTX_EDITION
    ) {
        Ok(())
    } else {
        Err("BAD_PQ_CONTEXT".into())
    }
}

#[wasm_bindgen(js_name = pqKeyFromSeed)]
pub fn pq_key_from_seed(seed: &[u8]) -> Result<String, BindingError> {
    let seed_arr: [u8; 32] = seed.try_into().map_err(|_| "INVALID_LENGTH")?;
    let sk = SigningKey::<MlDsa44>::from_seed(&seed_arr.into());
    let vk: [u8; limits::PQ_KEY_BYTES] = sk.verifying_key().encode().into();
    let key_id: [u8; 32] = Sha256::digest(vk).into();
    Ok(serde_json::json!({
        "algorithm": "ML-DSA-44",
        "keyId": hex::encode(key_id),
        "publicKey": hex::encode(vk),
    })
    .to_string())
}

#[wasm_bindgen(js_name = pqKeyId)]
pub fn pq_key_id(pubkey: &[u8]) -> Result<Vec<u8>, BindingError> {
    if pubkey.len() != limits::PQ_KEY_BYTES {
        return Err("INVALID_LENGTH".into());
    }
    Ok(Sha256::digest(pubkey).to_vec())
}

#[wasm_bindgen(js_name = pqPopMessage)]
pub fn pq_pop_message_js(
    network_id: &[u8],
    contract_id: &[u8],
    owner: &[u8],
    key_id: &[u8],
) -> Result<Vec<u8>, BindingError> {
    Ok(pq_pop_message(
        network_id.try_into().map_err(|_| "INVALID_LENGTH")?,
        contract_id.try_into().map_err(|_| "INVALID_LENGTH")?,
        owner.try_into().map_err(|_| "INVALID_LENGTH")?,
        key_id.try_into().map_err(|_| "INVALID_LENGTH")?,
    )
    .0
    .to_vec())
}

#[wasm_bindgen(js_name = pqWalletBindMessage)]
pub fn pq_wallet_bind_message_js(
    network_id: &[u8],
    contract_id: &[u8],
    owner: &[u8],
    key_id: &[u8],
) -> Result<Vec<u8>, BindingError> {
    Ok(wallet_pq_bind_message(
        network_id.try_into().map_err(|_| "INVALID_LENGTH")?,
        contract_id.try_into().map_err(|_| "INVALID_LENGTH")?,
        owner.try_into().map_err(|_| "INVALID_LENGTH")?,
        key_id.try_into().map_err(|_| "INVALID_LENGTH")?,
    )
    .0
    .to_vec())
}

#[wasm_bindgen(js_name = pqSign)]
pub fn pq_sign(seed: &[u8], message: &[u8], context: &[u8]) -> Result<Vec<u8>, BindingError> {
    allowed_context(context)?;
    let seed_arr: [u8; 32] = seed.try_into().map_err(|_| "INVALID_LENGTH")?;
    let sk = SigningKey::<MlDsa44>::from_seed(&seed_arr.into());
    let sig: [u8; limits::PQ_SIG_BYTES] = sk
        .expanded_key()
        .sign_deterministic(message, context)
        .map_err(|_| "PQ_SIGN_FAILED")?
        .encode()
        .into();
    Ok(sig.to_vec())
}

#[wasm_bindgen(js_name = pqVerify)]
pub fn pq_verify(
    pubkey: &[u8],
    message: &[u8],
    sig: &[u8],
    context: &[u8],
) -> Result<bool, BindingError> {
    allowed_context(context)?;
    let pk: [u8; limits::PQ_KEY_BYTES] = pubkey.try_into().map_err(|_| "INVALID_LENGTH")?;
    let signature: [u8; limits::PQ_SIG_BYTES] = sig.try_into().map_err(|_| "INVALID_LENGTH")?;
    Ok(verify_ml_dsa_44(&pk, message, &signature, context).is_ok())
}
