use crate::types::{
    AccountKey, MIN_AUTH_DATA_BYTES, SmartAccountError, WEBAUTHN_FLAG_UP, WebAuthnSignature,
};
use soroban_sdk::{Bytes, BytesN, Env, crypto::Hash};

use stemproof_webauthn::{MAX_CLIENT_DATA_BYTES, assertion_origin};

pub fn verify_passkey(
    env: &Env,
    root_passkey: &BytesN<65>,
    signature_payload: &Hash<32>,
    auth: &WebAuthnSignature,
) -> Result<(), SmartAccountError> {
    if auth.authenticator_data.len() < MIN_AUTH_DATA_BYTES {
        return Err(SmartAccountError::InvalidAuth);
    }
    let flags = auth
        .authenticator_data
        .get(32)
        .ok_or(SmartAccountError::InvalidAuth)?;
    if flags & WEBAUTHN_FLAG_UP == 0 {
        return Err(SmartAccountError::InvalidAuth);
    }

    let client_len = auth.client_data_json.len() as usize;
    if client_len == 0 || client_len > MAX_CLIENT_DATA_BYTES {
        return Err(SmartAccountError::InvalidAuth);
    }
    let mut client_buf = [0u8; MAX_CLIENT_DATA_BYTES];
    auth.client_data_json
        .copy_into_slice(&mut client_buf[..client_len]);
    let client_slice = &client_buf[..client_len];

    let (rp_id_hash, origin_hash): (BytesN<32>, BytesN<32>) = env
        .storage()
        .instance()
        .get(&AccountKey::RelyingParty)
        .ok_or(SmartAccountError::NotInitialized)?;
    let origin = assertion_origin(client_slice, &signature_payload.to_array())
        .ok_or(SmartAccountError::InvalidAuth)?;
    if auth.authenticator_data.slice(..32) != rp_id_hash.to_bytes()
        || env
            .crypto()
            .sha256(&Bytes::from_slice(env, origin))
            .to_array()
            != origin_hash.to_array()
    {
        return Err(SmartAccountError::InvalidAuth);
    }
    let client_data_hash = env.crypto().sha256(&auth.client_data_json);
    let mut signed_msg = Bytes::new(env);
    signed_msg.append(&auth.authenticator_data);
    signed_msg.extend_from_array(&client_data_hash.to_array());
    let digest = env.crypto().sha256(&signed_msg);

    env.crypto()
        .secp256r1_verify(root_passkey, &digest, &auth.signature);
    Ok(())
}
