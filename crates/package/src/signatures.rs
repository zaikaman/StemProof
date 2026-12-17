use crate::{digest, grant::Purchase, scalars::*};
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

pub fn verify_musician(
    item: &crate::grant::Item,
    message: Hash,
    sig: Fixed<64>,
    quote: bool,
) -> Result<(), ed25519_dalek::SignatureError> {
    verify(item.musician, message, sig).or_else(|err| {
        if item.musician.0 != item.payee.0 {
            return Err(err);
        }
        verify(
            item.musician,
            wallet_message(
                message,
                if quote {
                    "sign quote"
                } else {
                    "approve license"
                },
            ),
            sig,
        )
    })
}
pub fn verify_consents(p: &Purchase) -> Result<(), u8> {
    let order = digest::order(p);
    for x in &p.items {
        verify_musician(x, digest::consent(order, x.slot), x.signature, false)
            .map_err(|_| x.slot)?;
    }
    Ok(())
}
