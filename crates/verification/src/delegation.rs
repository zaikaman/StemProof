use ed25519_dalek::{Signature, VerifyingKey};
use p256::ecdsa::{
    Signature as P256Signature, VerifyingKey as P256VerifyingKey, signature::Verifier,
};
use sha2::{Digest, Sha256};
use stellar_xdr::*;

const B64URL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const MAX_CLIENT_DATA_BYTES: usize = 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DelegationPolicy {
    pub active: bool,
    pub expires_at: u64,
    pub max_per_order: i128,
    pub spent: i128,
    pub cap: i128,
    pub root_passkey: Option<[u8; 65]>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct DelegationOutcome {
    pub smart_account: String,
    pub delegate_id: Option<String>,
    pub is_passkey: bool,
    pub code: &'static str,
}

fn base64url_encode_32(input: &[u8; 32]) -> [u8; 43] {
    let mut out = [0u8; 43];
    let mut i = 0;
    let mut o = 0;
    while i < 30 {
        let n = ((input[i] as u32) << 16) | ((input[i + 1] as u32) << 8) | (input[i + 2] as u32);
        out[o] = B64URL[((n >> 18) & 63) as usize];
        out[o + 1] = B64URL[((n >> 12) & 63) as usize];
        out[o + 2] = B64URL[((n >> 6) & 63) as usize];
        out[o + 3] = B64URL[(n & 63) as usize];
        i += 3;
        o += 4;
    }
    let n = ((input[30] as u32) << 16) | ((input[31] as u32) << 8);
    out[40] = B64URL[((n >> 18) & 63) as usize];
    out[41] = B64URL[((n >> 12) & 63) as usize];
    out[42] = B64URL[((n >> 6) & 63) as usize];
    out
}

fn contains(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

fn map_lookup<'a>(entries: &'a [ScMapEntry], key: &str) -> Option<&'a ScVal> {
    entries.iter().find_map(|e| {
        if let ScVal::Symbol(sym) = &e.key
            && sym.0.as_slice() == key.as_bytes()
        {
            return Some(&e.val);
        }
        None
    })
}

/// Compute the Soroban authorization payload digest for `SorobanCredentials::Address`.
pub fn auth_payload_hash(
    network_id: [u8; 32],
    creds: &SorobanAddressCredentials,
    invocation: &SorobanAuthorizedInvocation,
) -> Result<[u8; 32], &'static str> {
    let preimage = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: Hash(network_id),
        nonce: creds.nonce,
        signature_expiration_ledger: creds.signature_expiration_ledger,
        invocation: invocation.clone(),
    });
    let bytes = preimage.to_xdr(Limits::none()).map_err(|_| "INVALID_TX")?;
    Ok(Sha256::digest(bytes).into())
}

/// Compute the Protocol 30 CAP-0071 authorization payload digest for
/// `SorobanCredentials::AddressV2` (`HashIdPreimage::SorobanAuthorizationWithAddress`).
pub fn auth_payload_hash_v2(
    network_id: [u8; 32],
    creds: &SorobanAddressCredentials,
    invocation: &SorobanAuthorizedInvocation,
) -> Result<[u8; 32], &'static str> {
    let preimage = HashIdPreimage::SorobanAuthorizationWithAddress(
        HashIdPreimageSorobanAuthorizationWithAddress {
            network_id: Hash(network_id),
            nonce: creds.nonce,
            signature_expiration_ledger: creds.signature_expiration_ledger,
            address: creds.address.clone(),
            invocation: invocation.clone(),
        },
    );
    let bytes = preimage.to_xdr(Limits::none()).map_err(|_| "INVALID_TX")?;
    Ok(Sha256::digest(bytes).into())
}

/// Verify a `CampaignSmartAccount` authorization entry (`Delegate` or `Passkey`)
/// offline against the Soroban authorization preimage and optional pinned policy.
///
/// - `Delegate` entries always verify Ed25519 cryptographically over the preimage,
///   and enforce `active`, `expires_at`, `max_per_order`, and `cap` when a policy is supplied.
/// - `Passkey` entries require a pinned uncompressed SEC1 `root_passkey` (failing closed
///   with `UNKNOWN_SIGNER` if absent), check WebAuthn UP/type/challenge binding, and verify
///   canonical low-S `secp256r1` ECDSA over `sha256(authenticator_data || sha256(client_data_json))`.
pub fn verify_auth_entry(
    network_id: [u8; 32],
    ledger_sequence: u32,
    ledger_ts: u64,
    expected_checkout: [u8; 32],
    order_amount: i128,
    entry: &SorobanAuthorizationEntry,
    delegate_policy: Option<&DelegationPolicy>,
) -> Result<DelegationOutcome, &'static str> {
    let (creds, is_v2) = match &entry.credentials {
        SorobanCredentials::Address(c) => (c, false),
        SorobanCredentials::AddressV2(c) => (c, true),
        _ => return Err("INVALID_AUTH"),
    };
    let ScAddress::Contract(contract_id) = &creds.address else {
        return Err("INVALID_AUTH");
    };
    if creds.signature_expiration_ledger < ledger_sequence {
        return Err("DELEGATION_EXPIRED");
    }
    let SorobanAuthorizedFunction::ContractFn(root_fn) = &entry.root_invocation.function else {
        return Err("INVALID_AUTH");
    };
    if root_fn.contract_address != ScAddress::Contract(ContractId(Hash(expected_checkout))) {
        return Err("WRONG_ORDER");
    }

    let payload = if is_v2 {
        auth_payload_hash_v2(network_id, creds, &entry.root_invocation)?
    } else {
        auth_payload_hash(network_id, creds, &entry.root_invocation)?
    };
    let smart_account = hex::encode(contract_id.0.0);

    let ScVal::Vec(Some(ScVec(items))) = &creds.signature else {
        return Err("INVALID_AUTH");
    };
    if items.len() != 2 {
        return Err("INVALID_AUTH");
    }
    let (ScVal::Symbol(kind), ScVal::Map(Some(ScMap(map_entries)))) = (&items[0], &items[1]) else {
        return Err("INVALID_AUTH");
    };

    if kind.0.as_slice() == b"Delegate" {
        let Some(ScVal::Bytes(ScBytes(pk_bytes))) = map_lookup(map_entries, "delegate_pubkey")
        else {
            return Err("INVALID_AUTH");
        };
        let Some(ScVal::Bytes(ScBytes(sig_bytes))) = map_lookup(map_entries, "signature") else {
            return Err("INVALID_AUTH");
        };
        let pk_arr: [u8; 32] = pk_bytes.as_slice().try_into().map_err(|_| "INVALID_AUTH")?;
        let sig_arr: [u8; 64] = sig_bytes
            .as_slice()
            .try_into()
            .map_err(|_| "INVALID_AUTH")?;
        let vk = VerifyingKey::from_bytes(&pk_arr).map_err(|_| "INVALID_AUTH")?;
        let sig = Signature::from_bytes(&sig_arr);
        vk.verify_strict(&payload, &sig).map_err(|_| "BAD_GRANT")?;

        if let Some(pol) = delegate_policy {
            if !pol.active {
                return Err("DELEGATION_REVOKED");
            }
            if ledger_ts >= pol.expires_at {
                return Err("DELEGATION_EXPIRED");
            }
            let next = pol
                .spent
                .checked_add(order_amount)
                .ok_or("DELEGATION_CAP_EXCEEDED")?;
            if order_amount > pol.max_per_order || next > pol.cap {
                return Err("DELEGATION_CAP_EXCEEDED");
            }
        }

        return Ok(DelegationOutcome {
            smart_account,
            delegate_id: Some(hex::encode(pk_arr)),
            is_passkey: false,
            code: "DELEGATION_VALID",
        });
    }

    if kind.0.as_slice() == b"Passkey" {
        let Some(ScVal::Bytes(ScBytes(auth_data))) = map_lookup(map_entries, "authenticator_data")
        else {
            return Err("INVALID_AUTH");
        };
        let Some(ScVal::Bytes(ScBytes(client_data))) = map_lookup(map_entries, "client_data_json")
        else {
            return Err("INVALID_AUTH");
        };
        let Some(ScVal::Bytes(ScBytes(sig_bytes))) = map_lookup(map_entries, "signature") else {
            return Err("INVALID_AUTH");
        };
        if auth_data.len() < 37
            || (auth_data[32] & 0x01) == 0
            || client_data.is_empty()
            || client_data.len() > MAX_CLIENT_DATA_BYTES
            || sig_bytes.len() != 64
        {
            return Err("INVALID_AUTH");
        }
        let client_slice = client_data.as_slice();
        if !contains(client_slice, b"\"type\":\"webauthn.get\"")
            && !contains(client_slice, b"\"type\": \"webauthn.get\"")
        {
            return Err("INVALID_AUTH");
        }
        let challenge_b64 = base64url_encode_32(&payload);
        let mut field = [0u8; 57];
        field[..13].copy_from_slice(b"\"challenge\":\"");
        field[13..56].copy_from_slice(&challenge_b64);
        field[56] = b'"';
        let mut field_sp = [0u8; 58];
        field_sp[..14].copy_from_slice(b"\"challenge\": \"");
        field_sp[14..57].copy_from_slice(&challenge_b64);
        field_sp[57] = b'"';
        if !contains(client_slice, &field) && !contains(client_slice, &field_sp) {
            return Err("INVALID_AUTH");
        }

        // Fail closed if the root passkey SEC1 key is not pinned in policy.
        let Some(root_pk_bytes) = delegate_policy.and_then(|p| p.root_passkey) else {
            return Err("UNKNOWN_SIGNER");
        };
        let vk = P256VerifyingKey::from_sec1_bytes(&root_pk_bytes).map_err(|_| "INVALID_AUTH")?;
        let sig = P256Signature::from_slice(sig_bytes.as_slice()).map_err(|_| "BAD_GRANT")?;
        // Enforce canonical low-S matching Soroban host secp256r1_verify semantics.
        if sig.normalize_s() != sig {
            return Err("BAD_GRANT");
        }
        let client_hash = Sha256::digest(client_slice);
        let mut signed_msg = Vec::with_capacity(auth_data.len() + 32);
        signed_msg.extend_from_slice(auth_data.as_slice());
        signed_msg.extend_from_slice(&client_hash);
        vk.verify(&signed_msg, &sig).map_err(|_| "BAD_GRANT")?;

        if let Some(pol) = delegate_policy {
            if ledger_ts >= pol.expires_at {
                return Err("DELEGATION_EXPIRED");
            }
            let next = pol
                .spent
                .checked_add(order_amount)
                .ok_or("DELEGATION_CAP_EXCEEDED")?;
            if order_amount > pol.max_per_order || next > pol.cap {
                return Err("DELEGATION_CAP_EXCEEDED");
            }
        }

        return Ok(DelegationOutcome {
            smart_account,
            delegate_id: None,
            is_passkey: true,
            code: "DELEGATION_VALID",
        });
    }

    Err("INVALID_AUTH")
}

/// Extract delegate public key hex from a `Delegate` authorization entry, if present.
pub fn extract_delegate_pubkey(entry: &SorobanAuthorizationEntry) -> Option<[u8; 32]> {
    let creds = match &entry.credentials {
        SorobanCredentials::Address(c) | SorobanCredentials::AddressV2(c) => c,
        _ => return None,
    };
    let ScVal::Vec(Some(ScVec(items))) = &creds.signature else {
        return None;
    };
    if items.len() != 2 {
        return None;
    }
    let (ScVal::Symbol(kind), ScVal::Map(Some(ScMap(map_entries)))) = (&items[0], &items[1]) else {
        return None;
    };
    if kind.0.as_slice() != b"Delegate" {
        return None;
    }
    let Some(ScVal::Bytes(ScBytes(pk_bytes))) = map_lookup(map_entries, "delegate_pubkey") else {
        return None;
    };
    pk_bytes.as_slice().try_into().ok()
}
