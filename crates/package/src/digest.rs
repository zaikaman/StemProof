use crate::{grant::*, scalars::*};
use sha2::{Digest, Sha256};
pub fn hash(label: &str, fields: &[&[u8]]) -> Hash {
    let mut h = Sha256::new();
    h.update(b"StemProof/v1/");
    h.update(label);
    h.update([0]);
    for field in fields {
        h.update(field)
    }
    Fixed(h.finalize().into())
}
pub fn terms(t: &Terms) -> Hash {
    let recipe = t
        .initial_recipe
        .as_ref()
        .map_or(&[][..], |r| r.0.as_slice());
    hash(
        "terms",
        &[
            &t.salt.0,
            &t.campaign_id.0,
            &t.recipient_id.0,
            &t.editor.0,
            &[t.use_code],
            &t.valid_from.0.to_be_bytes(),
            &t.valid_until.0.to_be_bytes(),
            &t.flags.to_be_bytes(),
            &[u8::from(t.initial_recipe.is_some())],
            recipe,
            &(t.agreement.len() as u32).to_be_bytes(),
            t.agreement.as_bytes(),
        ],
    )
}
pub fn item(x: &Item) -> Hash {
    hash(
        "item",
        &[
            &[x.slot],
            &x.musician.0,
            &x.source.0,
            &x.terms.0,
            &x.payee.0,
            &x.price.0.to_be_bytes(),
            &x.accept_before.0.to_be_bytes(),
        ],
    )
}
pub fn quote(p: &Purchase, x: &Item) -> Hash {
    hash(
        "quote",
        &[
            &p.network_id.0,
            &p.checkout.0,
            &p.native_sac.0,
            &p.payer.0,
            &p.order_id.0,
            &item(x).0,
        ],
    )
}
pub fn order(p: &Purchase) -> Hash {
    hash(
        "order",
        &[
            &p.network_id.0,
            &p.checkout.0,
            &p.native_sac.0,
            &p.payer.0,
            &p.order_id.0,
            &item(&p.items[0]).0,
            &item(&p.items[1]).0,
            &item(&p.items[2]).0,
        ],
    )
}
pub fn consent(order: Hash, slot: u8) -> Hash {
    hash("consent", &[&order.0, &[slot]])
}
