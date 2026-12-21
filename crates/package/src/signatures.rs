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
        if x.musician.0 == x.payee.0 {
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
