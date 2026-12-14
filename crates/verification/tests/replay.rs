// RFC 8032 section 7.1, TEST 1. Public data only. This exercises the
// locked verifier dependency without issuing a signature or claiming payment.
use ed25519_dalek::{Signature, VerifyingKey};

fn decode<const N: usize>(hex: &str) -> [u8; N] {
    assert_eq!(hex.len(), 2 * N);
    std::array::from_fn(|i| u8::from_str_radix(&hex[2 * i..2 * i + 2], 16).unwrap())
}

#[test]
fn immutable_signature_rejects_a_changed_message() {
    let key = VerifyingKey::from_bytes(&decode(
        "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a",
    ))
    .unwrap();
    let signature = Signature::from_bytes(&decode(concat!(
        "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155",
        "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b"
    )));
    key.verify_strict(b"", &signature).unwrap();
    assert!(key.verify_strict(b"x", &signature).is_err());
}
