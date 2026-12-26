use crate::types::{
    MAX_CLIENT_DATA_BYTES, MIN_AUTH_DATA_BYTES, SmartAccountError, WEBAUTHN_FLAG_UP,
    WebAuthnSignature,
};
use soroban_sdk::{Bytes, BytesN, Env, crypto::Hash};

const B64URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/// Encode a 32-byte digest into unpadded base64url (always 43 ASCII bytes).
pub fn base64url_encode_32(input: &[u8; 32]) -> [u8; 43] {
    let mut out = [0u8; 43];
    let mut i = 0;
    let mut o = 0;
    while i < 30 {
        let b0 = input[i] as u32;
        let b1 = input[i + 1] as u32;
        let b2 = input[i + 2] as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        out[o] = B64URL[((n >> 18) & 63) as usize];
        out[o + 1] = B64URL[((n >> 12) & 63) as usize];
        out[o + 2] = B64URL[((n >> 6) & 63) as usize];
        out[o + 3] = B64URL[(n & 63) as usize];
        i += 3;
        o += 4;
    }
    let b0 = input[30] as u32;
    let b1 = input[31] as u32;
    let n = (b0 << 16) | (b1 << 8);
    out[40] = B64URL[((n >> 18) & 63) as usize];
    out[41] = B64URL[((n >> 12) & 63) as usize];
    out[42] = B64URL[((n >> 6) & 63) as usize];
    out
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    if needle.is_empty() || needle.len() > haystack.len() {
        return false;
    }
    let limit = haystack.len() - needle.len();
    let mut i = 0;
    while i <= limit {
        let mut matched = true;
        let mut j = 0;
        while j < needle.len() {
            if haystack[i + j] != needle[j] {
                matched = false;
                break;
            }
            j += 1;
        }
        if matched {
            return true;
        }
        i += 1;
    }
    false
}

/// Verify a WebAuthn secp256r1 assertion over `signature_payload`.
///
/// Validates:
/// 1. `authenticator_data` is at least 37 bytes and has User Present (`0x01`) set.
/// 2. `client_data_json` is bounded (`<= 1024 B`), declares `webauthn.get`, and binds
///    the exact base64url-encoded `signature_payload`.
/// 3. `secp256r1_verify(root_passkey, sha256(authenticator_data || sha256(client_data_json)), signature)`.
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

    if !contains(client_slice, b"\"type\":\"webauthn.get\"")
        && !contains(client_slice, b"\"type\": \"webauthn.get\"")
    {
        return Err(SmartAccountError::InvalidAuth);
    }

    let challenge_b64 = base64url_encode_32(&signature_payload.to_array());
    let mut challenge_field = [0u8; 13 + 43 + 1];
    challenge_field[..13].copy_from_slice(b"\"challenge\":\"");
    challenge_field[13..56].copy_from_slice(&challenge_b64);
    challenge_field[56] = b'"';
    let mut challenge_field_sp = [0u8; 14 + 43 + 1];
    challenge_field_sp[..14].copy_from_slice(b"\"challenge\": \"");
    challenge_field_sp[14..57].copy_from_slice(&challenge_b64);
    challenge_field_sp[57] = b'"';

    if !contains(client_slice, &challenge_field) && !contains(client_slice, &challenge_field_sp) {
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
