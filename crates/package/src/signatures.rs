use crate::{
    grant::{OrderItems, Purchase},
    scalars::*,
};
use ed25519_dalek::{Signature, VerifyingKey};
pub fn verify(
    key: Hash,
    message: Hash,
    sig: Fixed<64>,
) -> Result<(), ed25519_dalek::SignatureError> {
    VerifyingKey::from_bytes(&key.0)?.verify_strict(&message.0, &Signature::from_bytes(&sig.0))
}
pub fn wallet_message(message: Hash, action: &str) -> Hash {
    use sha2::{Digest, Sha256};
    let text = format!(
        "Stellar Signed Message:\nStemProof: {action}\n{}",
        hex::encode(message.0)
    );
    Fixed(Sha256::digest(text.as_bytes()).into())
}

pub fn verify_standing_grant<I: OrderItems>(
    p: &Purchase<I>,
    x: &crate::grant::Item,
) -> Result<(), ed25519_dalek::SignatureError> {
    if I::MULTI && x.allowed_flags & 1024 != 0 {
        return verify(
            x.musician,
            wallet_message(crate::digest::private_grant(p, x), "sign permission"),
            x.grant_signature,
        );
    }
    let d = crate::digest::standing_grant(p, x);
    verify(
        x.musician,
        if x.payee.1.is_none() && x.musician.0 == x.payee.0 {
            wallet_message(d, "publish stem")
        } else {
            d
        },
        x.grant_signature,
    )
}
pub fn verify_standing_grants<I: OrderItems>(p: &Purchase<I>) -> Result<(), u8> {
    for x in p.items.as_ref() {
        verify_standing_grant(p, x).map_err(|_| x.slot)?;
    }
    Ok(())
}

/// Verify a FIPS 204 ML-DSA-44 signature using the exact same RustCrypto
/// `ml-dsa 0.1.3` implementation used inside the Soroban Protocol 30 host.
pub fn verify_ml_dsa_44(
    pubkey: &[u8; crate::limits::PQ_KEY_BYTES],
    message: &[u8],
    sig: &[u8; crate::limits::PQ_SIG_BYTES],
    context: &[u8],
) -> Result<(), &'static str> {
    use ml_dsa::{MlDsa44, Signature as MlSig, VerifyingKey as MlVk};
    if context.len() > 255 {
        return Err("BAD_PQ_CONTEXT");
    }
    let vk_enc: ml_dsa::EncodedVerifyingKey<MlDsa44> = (*pubkey).into();
    let vk = MlVk::<MlDsa44>::decode(&vk_enc);
    let sig_enc: ml_dsa::EncodedSignature<MlDsa44> = (*sig).into();
    let signature = MlSig::<MlDsa44>::decode(&sig_enc).ok_or("PQ_MISMATCH")?;
    if vk.verify_with_context(message, context, &signature) {
        Ok(())
    } else {
        Err("PQ_MISMATCH")
    }
}

pub fn wallet_pq_bind_message(
    network_id: &[u8; 32],
    contract_id: &[u8; 32],
    owner: &[u8; 32],
    key_id: &[u8; 32],
) -> Hash {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(b"StemProof/v4/pq_key_bind\0");
    h.update(network_id);
    h.update(contract_id);
    h.update(owner);
    h.update(key_id);
    let digest: [u8; 32] = h.finalize().into();
    wallet_message(Fixed(digest), "bind pq key")
}

pub fn pq_pop_message(
    network_id: &[u8; 32],
    contract_id: &[u8; 32],
    owner: &[u8; 32],
    key_id: &[u8; 32],
) -> Hash {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(b"StemProof/v4/pq_key_pop\0");
    h.update(network_id);
    h.update(contract_id);
    h.update(owner);
    h.update(key_id);
    Fixed(h.finalize().into())
}
