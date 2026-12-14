use crate::{digest, grant::Purchase, scalars::*};
use ed25519_dalek::{Signature, VerifyingKey};
pub fn verify(
    key: Hash,
    message: Hash,
    sig: Fixed<64>,
) -> Result<(), ed25519_dalek::SignatureError> {
    VerifyingKey::from_bytes(&key.0)?.verify_strict(&message.0, &Signature::from_bytes(&sig.0))
}
pub fn verify_consents(p: &Purchase) -> Result<(), u8> {
    let order = digest::order(p);
    for x in &p.items {
        verify(x.musician, digest::consent(order, x.slot), x.signature).map_err(|_| x.slot)?;
    }
    Ok(())
}
