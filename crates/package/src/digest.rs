use crate::{grant::*, scalars::*};
use sha2::{Digest, Sha256};
pub(crate) fn optional<const N: usize>(value: Option<[u8; N]>) -> Vec<u8> {
    let mut out = vec![u8::from(value.is_some())];
    if let Some(bytes) = value {
        out.extend(bytes)
    }
    out
}
pub(crate) fn v4(label: &str, fields: &[&[u8]]) -> Hash {
    let mut h = Sha256::new();
    h.update(b"StemProof/v4/");
    h.update(label);
    h.update([0]);
    for field in fields {
        h.update(field)
    }
    Fixed(h.finalize().into())
}
pub fn hash(label: &str, fields: &[&[u8]]) -> Hash {
    versioned(false, label, fields)
}
pub fn versioned(multi: bool, label: &str, fields: &[&[u8]]) -> Hash {
    let mut h = Sha256::new();
    h.update(if multi {
        b"StemProof/v3/"
    } else {
        b"StemProof/v2/"
    });
    h.update(label);
    h.update([0]);
    for field in fields {
        h.update(field)
    }
    Fixed(h.finalize().into())
}
pub fn terms(t: &Terms) -> Hash {
    terms_for(t, false)
}
pub fn terms_for<const N: usize>(t: &Terms<N>, multi: bool) -> Hash {
    let recipe = t
        .initial_recipe
        .as_ref()
        .map_or(&[][..], |r| r.0.as_slice());
    versioned(
        multi,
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
pub fn agreement(text: &str) -> Hash {
    Fixed(Sha256::digest(text.as_bytes()).into())
}
pub fn standing_grant<I: OrderItems>(p: &Purchase<I>, x: &Item) -> Hash {
    if !I::MULTI {
        return StandingGrantInput::new(p, x).digest();
    }
    RecordingGrant::new(p, x).digest()
}
pub fn private_grant<I: OrderItems>(p: &Purchase<I>, x: &Item) -> Hash {
    if p.asset.is_some() {
        return v4(
            "private_grant",
            &[&standing_grant(p, x).0, &p.payer.0, &x.terms.0],
        );
    }
    versioned(
        true,
        "private_grant",
        &[&standing_grant(p, x).0, &p.payer.0, &x.terms.0],
    )
}
pub fn item<I: OrderItems>(p: &Purchase<I>, x: &Item) -> Hash {
    if p.asset.is_some() {
        return v4(
            "item",
            &[
                &[x.slot],
                &standing_grant(p, x).0,
                &x.terms.0,
                &x.price.0.to_be_bytes(),
                &x.granted_flags.to_be_bytes(),
                &optional(x.payee_mux_id.map(|n| n.0.to_be_bytes())),
                &optional(x.pq_key_id.map(|k| k.0)),
            ],
        );
    }
    versioned(
        I::MULTI,
        "item",
        &[
            &[x.slot],
            &standing_grant(p, x).0,
            &x.terms.0,
            &x.price.0.to_be_bytes(),
            &x.granted_flags.to_be_bytes(),
        ],
    )
}
pub fn order<I: OrderItems>(p: &Purchase<I>) -> Hash {
    order_mode(p, 0)
}
pub fn order_mode<I: OrderItems>(p: &Purchase<I>, mode: u32) -> Hash {
    let mut items = Vec::new();
    for x in p.items.as_ref() {
        items.extend(item(p, x).0);
    }
    if let Some(asset) = p.asset {
        return v4(
            "order",
            &[
                &p.network_id.0,
                &p.checkout.0,
                &asset.0,
                &mode.to_be_bytes(),
                &p.payer.0,
                &p.order_id.0,
                &items,
            ],
        );
    }
    versioned(
        I::MULTI,
        "order",
        &[
            &p.network_id.0,
            &p.checkout.0,
            &p.native_sac.0,
            &p.payer.0,
            &p.order_id.0,
            &items,
        ],
    )
}
