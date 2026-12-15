use crate::{digest, scalars::*};
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Purchase {
    pub network_id: Hash,
    pub checkout: Address<true>,
    pub native_sac: Address<true>,
    pub payer: Address<false>,
    pub order_id: Hash,
    pub items: [Item; 3],
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Item {
    pub slot: u8,
    pub musician: Hash,
    pub source: Hash,
    pub terms: Hash,
    pub payee: Address<false>,
    pub price: Decimal,
    pub accept_before: Decimal,
    pub signature: Fixed<64>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Terms {
    pub salt: Hash,
    pub campaign_id: Hash,
    pub recipient_id: Hash,
    pub editor: Hash,
    pub use_code: u8,
    pub valid_from: Decimal,
    pub valid_until: Decimal,
    pub flags: u16,
    #[serde(deserialize_with = "Option::deserialize")]
    pub initial_recipe: Option<Fixed<57>>,
    pub agreement: String,
}
pub fn public(p: &Purchase) -> Result<(), &'static str> {
    let mut total = 0u64;
    for (i, x) in p.items.iter().enumerate() {
        if x.slot as usize != i
            || x.payee == p.payer
            || x.price.0 == 0
            || x.accept_before.0 == 0
            || p.items[..i]
                .iter()
                .any(|y| x.musician == y.musician || x.payee == y.payee || x.source == y.source)
        {
            return Err("INVALID_ITEMS");
        }
        total = total.checked_add(x.price.0).ok_or("PRICE_OVERFLOW")?;
    }
    Ok(())
}
pub fn validate(p: &Purchase, terms: &[Terms; 3]) -> Result<(), &'static str> {
    public(p)?;
    let first = &terms[0];
    if let Some(bytes) = first.initial_recipe {
        stemproof_audio::recipe::Recipe::parse(&bytes.0)?;
    }
    let locked = terms.iter().any(|t| t.flags & 64 == 0);
    for (x, t) in p.items.iter().zip(terms) {
        if t.flags > 255
            || t.use_code != 1
            || t.valid_from.0 >= t.valid_until.0
            || !(1..=crate::limits::AGREEMENT).contains(&t.agreement.len())
            || t.agreement
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\t' | '\n' | '\r'))
        {
            return Err("INVALID_TERMS");
        }
        if t.campaign_id != first.campaign_id
            || t.recipient_id != first.recipient_id
            || t.editor != first.editor
        {
            return Err("PROJECT_MISMATCH");
        }
        if t.initial_recipe.is_some() != locked
            || t.initial_recipe != first.initial_recipe
            || t.initial_recipe.is_some_and(|r| r.0[..2] != [1, 0])
        {
            return Err("ARRANGEMENT_MISMATCH");
        }
        if digest::terms(t) != x.terms {
            return Err("TERMS_CHANGED");
        }
    }
    Ok(())
}
