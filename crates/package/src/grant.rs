use crate::{digest, scalars::*};
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Purchase<I = [Item; 3]> {
    pub network_id: Hash,
    pub checkout: Address<true>,
    pub native_sac: Address<true>,
    pub payer: Address<false>,
    pub order_id: Hash,
    pub items: I,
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
    pub valid_until: Decimal,
    pub min_price: Decimal,
    pub allowed_flags: u16,
    pub granted_flags: u16,
    pub use_code: u8,
    pub valid_from: Decimal,
    pub agreement_digest: Hash,
    pub grant_signature: Fixed<64>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Terms<const N: usize = 57> {
    pub salt: Hash,
    pub campaign_id: Hash,
    pub recipient_id: Hash,
    pub editor: Hash,
    pub use_code: u8,
    pub valid_from: Decimal,
    pub valid_until: Decimal,
    pub flags: u16,
    #[serde(deserialize_with = "Option::deserialize")]
    pub initial_recipe: Option<Fixed<N>>,
    pub agreement: String,
}
pub trait OrderItems: AsRef<[Item]> {
    const MULTI: bool;
}
impl OrderItems for [Item; 3] {
    const MULTI: bool = false;
}
impl OrderItems for Vec<Item> {
    const MULTI: bool = true;
}
pub const MAX_LICENSES: usize = 16;
pub type LicenseOrder = Purchase<Vec<Item>>;
pub fn public<I: OrderItems>(p: &Purchase<I>) -> Result<(), &'static str> {
    let items = p.items.as_ref();
    if I::MULTI && !(1..=MAX_LICENSES).contains(&items.len()) {
        return Err("INVALID_ITEMS");
    }
    let mut paid_count = 0u8;
    let mut total = 0u64;
    for (i, x) in items.iter().enumerate() {
        let self_owned = x.payee == p.payer;
        if x.slot as usize != i
            || (self_owned && x.price.0 != 0)
            || (!self_owned && (x.min_price.0 == 0 || x.price.0 < x.min_price.0))
            || x.allowed_flags > if I::MULTI { 2047 } else { 255 }
            || (x.allowed_flags & 1024 != 0
                && (self_owned
                    || x.price != x.min_price
                    || x.granted_flags != (x.allowed_flags & 1023)
                    || x.payee.0 != x.musician.0))
            || x.granted_flags & !x.allowed_flags != 0
            || x.use_code != 1
            || x.valid_from.0 >= x.valid_until.0
            || items[..i].iter().any(|y| {
                x.source == y.source
                    || (!(I::MULTI || self_owned && y.payee == p.payer)
                        && (x.musician == y.musician || x.payee == y.payee))
            })
        {
            return Err("INVALID_ITEMS");
        }
        if !self_owned {
            paid_count += 1;
            total = total.checked_add(x.price.0).ok_or("PRICE_OVERFLOW")?;
        }
    }
    if paid_count == 0 || total == 0 {
        return Err("INVALID_ITEMS");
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
        if !x.matches_terms(p.payer, t) {
            return Err("TERMS_CHANGED");
        }
    }
    Ok(())
}

impl Item {
    pub fn matches_terms(&self, payer: Address<false>, t: &Terms) -> bool {
        let valid_price = if self.payee == payer {
            self.price.0 == 0
        } else {
            self.min_price.0 > 0 && self.price.0 >= self.min_price.0
        };
        valid_price
            && self.granted_flags & !self.allowed_flags == 0
            && t.flags == self.granted_flags
            && t.use_code == self.use_code
            && t.valid_from.0 >= self.valid_from.0
            && t.valid_until.0 <= self.valid_until.0
            && digest::agreement(&t.agreement) == self.agreement_digest
            && digest::terms(t) == self.terms
    }
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct StandingGrantInput {
    pub network_id: Hash,
    pub checkout: Address<true>,
    pub native_sac: Address<true>,
    pub slot: u8,
    pub musician: Hash,
    pub payee: Address<false>,
    pub source: Hash,
    pub min_price: Decimal,
    pub allowed_flags: u16,
    pub use_code: u8,
    pub valid_from: Decimal,
    pub valid_until: Decimal,
    pub agreement_digest: Hash,
}
impl StandingGrantInput {
    pub fn new<I>(p: &Purchase<I>, x: &Item) -> Self {
        Self {
            network_id: p.network_id,
            checkout: p.checkout,
            native_sac: p.native_sac,
            slot: x.slot,
            musician: x.musician,
            payee: x.payee,
            source: x.source,
            min_price: x.min_price,
            allowed_flags: x.allowed_flags,
            use_code: x.use_code,
            valid_from: x.valid_from,
            valid_until: x.valid_until,
            agreement_digest: x.agreement_digest,
        }
    }
    pub fn digest(&self) -> Hash {
        digest::hash(
            "standing_grant",
            &[
                &self.network_id.0,
                &self.checkout.0,
                &self.native_sac.0,
                &[self.slot],
                &self.musician.0,
                &self.payee.0,
                &self.source.0,
                &self.min_price.0.to_be_bytes(),
                &self.allowed_flags.to_be_bytes(),
                &[self.use_code],
                &self.valid_from.0.to_be_bytes(),
                &self.valid_until.0.to_be_bytes(),
                &self.agreement_digest.0,
            ],
        )
    }
    pub fn verify(&self, sig: Fixed<64>) -> Result<(), ed25519_dalek::SignatureError> {
        use crate::signatures::{verify, wallet_message};
        let d = self.digest();
        verify(
            self.musician,
            if self.musician.0 == self.payee.0 {
                wallet_message(d, "publish stem")
            } else {
                d
            },
            sig,
        )
    }
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RecordingGrant {
    pub network_id: Hash,
    pub checkout: Address<true>,
    pub native_sac: Address<true>,
    pub musician: Hash,
    pub payee: Address<false>,
    pub source: Hash,
    pub min_price: Decimal,
    pub allowed_flags: u16,
    pub use_code: u8,
    pub valid_from: Decimal,
    pub valid_until: Decimal,
    pub agreement_digest: Hash,
}
impl RecordingGrant {
    pub fn new<I>(p: &Purchase<I>, x: &Item) -> Self {
        Self {
            network_id: p.network_id,
            checkout: p.checkout,
            native_sac: p.native_sac,
            musician: x.musician,
            payee: x.payee,
            source: x.source,
            min_price: x.min_price,
            allowed_flags: x.allowed_flags,
            use_code: x.use_code,
            valid_from: x.valid_from,
            valid_until: x.valid_until,
            agreement_digest: x.agreement_digest,
        }
    }
    pub fn digest(&self) -> Hash {
        digest::versioned(
            true,
            "standing_grant",
            &[
                &self.network_id.0,
                &self.checkout.0,
                &self.native_sac.0,
                &self.musician.0,
                &self.payee.0,
                &self.source.0,
                &self.min_price.0.to_be_bytes(),
                &self.allowed_flags.to_be_bytes(),
                &[self.use_code],
                &self.valid_from.0.to_be_bytes(),
                &self.valid_until.0.to_be_bytes(),
                &self.agreement_digest.0,
            ],
        )
    }
    pub fn verify(&self, sig: Fixed<64>) -> Result<(), ed25519_dalek::SignatureError> {
        use crate::signatures::{verify, wallet_message};
        let d = self.digest();
        verify(
            self.musician,
            if self.musician.0 == self.payee.0 {
                wallet_message(d, "publish stem")
            } else {
                d
            },
            sig,
        )
    }
}
