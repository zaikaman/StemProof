use crate::{digest, scalars::*};
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Purchase<I = [Item; 3]> {
    pub network_id: Hash,
    pub checkout: Address<true>,
    pub native_sac: Address<true>,
    pub payer: Address<false>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset: Option<Address<true>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub inline_pq_keys: Vec<Fixed<1312>>,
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
    pub payee: Payee,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payee_mux_id: Option<Decimal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pq_key_id: Option<Hash>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inline_pq_index: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pq_sig: Option<Box<Fixed<2420>>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wallet_pq_binding_sig: Option<Fixed<64>>,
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
#[allow(clippy::too_many_arguments)]
pub fn validate_item_terms_bounds(
    self_owned: bool,
    min_price: u64,
    price: u64,
    allowed_flags: u16,
    granted_flags: u16,
    use_code: u8,
    valid_from: u64,
    valid_until: u64,
    payee_is_musician: bool,
    multi: bool,
) -> Result<(), &'static str> {
    if (self_owned && price != 0)
        || (!self_owned && (min_price == 0 || price < min_price))
        || allowed_flags > if multi { 2047 } else { 255 }
        || (allowed_flags & 1024 != 0
            && (self_owned
                || price != min_price
                || granted_flags != (allowed_flags & 1023)
                || !payee_is_musician))
        || granted_flags & !allowed_flags != 0
        || use_code != 1
        || valid_from >= valid_until
    {
        return Err("INVALID_ITEMS");
    }
    Ok(())
}

pub fn accumulate_payout(
    total: u64,
    paid_count: u8,
    self_owned: bool,
    price: u64,
) -> Result<(u64, u8), &'static str> {
    if self_owned {
        return Ok((total, paid_count));
    }
    let next_count = paid_count.checked_add(1).ok_or("INVALID_ITEMS")?;
    let next_total = total.checked_add(price).ok_or("PRICE_OVERFLOW")?;
    Ok((next_total, next_count))
}

pub fn finalize_payouts(paid_count: u8, total: u64) -> Result<(), &'static str> {
    if paid_count == 0 || total == 0 {
        return Err("INVALID_ITEMS");
    }
    Ok(())
}

pub fn public<I: OrderItems>(p: &Purchase<I>) -> Result<(), &'static str> {
    if !I::MULTI && p.asset.is_some() {
        return Err("ASSET_MISMATCH");
    }
    let items = p.items.as_ref();
    if I::MULTI && !(1..=MAX_LICENSES).contains(&items.len()) {
        return Err("INVALID_ITEMS");
    }
    if p.inline_pq_keys.len() > items.len() || (p.asset.is_none() && !p.inline_pq_keys.is_empty()) {
        return Err("INVALID_ITEMS");
    }
    let mut paid_count = 0u8;
    let mut total = 0u64;
    for (i, x) in items.iter().enumerate() {
        if x.payee.1 != x.payee_mux_id.map(|id| id.0)
            || (p.asset.is_none() && (x.payee.1.is_some() || x.pq_key_id.is_some()))
        {
            return Err("MUXED_PAYEE_MISMATCH");
        }
        if x.pq_key_id.is_some() != x.pq_sig.is_some()
            || x.inline_pq_index.is_some() != x.wallet_pq_binding_sig.is_some()
            || x.inline_pq_index
                .is_some_and(|i| x.pq_key_id.is_none() || i as usize >= p.inline_pq_keys.len())
        {
            return Err("PQ_MISMATCH");
        }
        let self_owned = x.payee == p.payer;
        if x.slot as usize != i
            || items[..i].iter().any(|y| {
                x.source == y.source
                    || (!(I::MULTI || self_owned && y.payee == p.payer)
                        && (x.musician == y.musician || x.payee == y.payee))
            })
        {
            return Err("INVALID_ITEMS");
        }
        validate_item_terms_bounds(
            self_owned,
            x.min_price.0,
            x.price.0,
            x.allowed_flags,
            x.granted_flags,
            x.use_code,
            x.valid_from.0,
            x.valid_until.0,
            x.payee.0 == x.musician.0,
            I::MULTI,
        )?;
        (total, paid_count) = accumulate_payout(total, paid_count, self_owned, x.price.0)?;
    }
    finalize_payouts(paid_count, total)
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
            payee: Address(x.payee.0),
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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub asset: Option<Address<true>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payee_mux_id: Option<Decimal>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pq_key_id: Option<Hash>,
    pub network_id: Hash,
    pub checkout: Address<true>,
    pub native_sac: Address<true>,
    pub musician: Hash,
    pub payee: Payee,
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
            payee_mux_id: x.payee_mux_id,
            asset: p.asset,
            pq_key_id: x.pq_key_id,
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
        if let Some(asset) = self.asset {
            return digest::v4(
                "standing_grant",
                &[
                    &self.network_id.0,
                    &self.checkout.0,
                    &asset.0,
                    &self.musician.0,
                    &self.payee.0,
                    &digest::optional(self.payee_mux_id.map(|n| n.0.to_be_bytes())),
                    &self.source.0,
                    &self.min_price.0.to_be_bytes(),
                    &self.allowed_flags.to_be_bytes(),
                    &[self.use_code],
                    &self.valid_from.0.to_be_bytes(),
                    &self.valid_until.0.to_be_bytes(),
                    &self.agreement_digest.0,
                    &digest::optional(self.pq_key_id.map(|k| k.0)),
                ],
            );
        }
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
        if self.payee.1 != self.payee_mux_id.map(|v| v.0)
            || (self.asset.is_none() && (self.payee.1.is_some() || self.pq_key_id.is_some()))
        {
            return Err(ed25519_dalek::SignatureError::new());
        }
        let d = self.digest();
        let legacy_raw_v4 = self.asset.is_some()
            && self.checkout.encoded()
                == "CD4T5LJQRQHRWQOW23S3JLBNTAPEVG7B4QUICHUWGGRS4DWREY3G7CW3"
            && (self.payee.1.is_some() || self.musician.0 != self.payee.0);
        let use_sep53 = if self.asset.is_some() {
            !legacy_raw_v4
        } else {
            self.payee.1.is_none() && self.musician.0 == self.payee.0
        };
        verify(
            self.musician,
            if use_sep53 {
                wallet_message(d, "publish stem")
            } else {
                d
            },
            sig,
        )
    }
}
