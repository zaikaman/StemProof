use ed25519_dalek::{Signer, SigningKey};
use stemproof_package::{digest, manifest::Manifest, scalars::Fixed};
use stemproof_verification::brief::Brief;
pub fn key() -> SigningKey {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes).unwrap();
    SigningKey::from_bytes(&bytes)
}

// Isolated authorization tests. None of these orders claim payment or reuse a receipt.
pub fn sign_grants(m: &mut Manifest, editor: &SigningKey) {
    let musicians = [key(), key(), key()];
    for (i, item) in m.purchase.items.iter_mut().enumerate() {
        item.musician = Fixed(musicians[i].verifying_key().to_bytes());
        item.allowed_flags |= m.private_terms[i].flags;
        item.granted_flags = m.private_terms[i].flags;
        item.agreement_digest = digest::agreement(&m.private_terms[i].agreement);
        item.terms = digest::terms(&m.private_terms[i]);
    }
    let p = m.purchase.clone();
    for (item, key) in m.purchase.items.iter_mut().zip(musicians) {
        item.grant_signature = Fixed(key.sign(&digest::standing_grant(&p, item).0).to_bytes());
    }
    sign_edition(m, editor);
}

pub fn sign_edition(m: &mut Manifest, editor: &SigningKey) {
    m.edition.signature = Fixed(editor.sign(&m.edition.digest(&m.purchase).0).to_bytes());
}

pub fn brief(m: &Manifest) -> Brief {
    let mut b = Brief::decode(include_bytes!("../../../../fixtures/briefs/a.json")).unwrap();
    b.campaign_id = m.private_terms[0].campaign_id;
    b.recipient_id = m.private_terms[0].recipient_id;
    b
}
