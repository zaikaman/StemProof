use super::*;
use serde::{
    Deserialize, Serialize,
    de::{DeserializeSeed, Error, MapAccess, SeqAccess, Visitor},
};
use stemproof_package::{grant::Terms, scalars::Hash};
use stemproof_verification::{findings::Status, identity, permissions::edits, policy, settlement};

// Use the same canonical parser for public address entry and signed orders.
#[wasm_bindgen(js_name=validPayout)]
pub fn valid_payout(value: &str) -> bool {
    use serde::de::value::{Error, StrDeserializer};
    use stemproof_package::scalars::Address;
    value.len() == 56 && Address::<false>::deserialize(StrDeserializer::<Error>::new(value)).is_ok()
}

// Validate without building an unbounded Value tree or silently overwriting keys.
struct Strict(u8);
impl<'de> DeserializeSeed<'de> for Strict {
    type Value = ();
    fn deserialize<D: serde::Deserializer<'de>>(self, d: D) -> Result<(), D::Error> {
        d.deserialize_any(self)
    }
}
impl Strict {
    fn child<E: Error>(&self) -> Result<Self, E> {
        if self.0 >= 16 {
            return Err(E::custom("depth"));
        }
        Ok(Self(self.0 + 1))
    }
}
impl<'de> Visitor<'de> for Strict {
    type Value = ();
    fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str("bounded JSON")
    }
    fn visit_map<A: MapAccess<'de>>(self, mut a: A) -> Result<(), A::Error> {
        let next = self.child()?;
        let mut keys = std::collections::HashSet::new();
        while let Some(k) = a.next_key::<String>()? {
            if keys.len() >= 1024 || !keys.insert(k) {
                return Err(A::Error::custom("invalid key"));
            }
            a.next_value_seed(Strict(next.0))?;
        }
        Ok(())
    }
    fn visit_seq<A: SeqAccess<'de>>(self, mut a: A) -> Result<(), A::Error> {
        let next = self.child()?;
        while a.next_element_seed(Strict(next.0))?.is_some() {}
        Ok(())
    }
    fn visit_str<E: Error>(self, _: &str) -> Result<(), E> {
        Ok(())
    }
    fn visit_bool<E: Error>(self, _: bool) -> Result<(), E> {
        Ok(())
    }
    fn visit_unit<E: Error>(self) -> Result<(), E> {
        Ok(())
    }
    fn visit_u64<E: Error>(self, n: u64) -> Result<(), E> {
        u32::try_from(n).map(|_| ()).map_err(E::custom)
    }
}
#[wasm_bindgen(js_name=strictJson)]
pub fn strict_json(raw: &[u8]) -> Result<String, BindingError> {
    if raw.len() > 16 * 1024 * 1024 {
        return Err("LIMIT".into());
    }
    let mut d = serde_json::Deserializer::from_slice(raw);
    Strict(0)
        .deserialize(&mut d)
        .and_then(|_| d.end())
        .map_err(|_| "INVALID_RECORD")?;
    String::from_utf8(raw.to_vec()).map_err(|_| "INVALID_RECORD".into())
}

#[wasm_bindgen(js_name=singleQuoteDigest)]
pub fn single_quote_digest(raw: &[u8]) -> Result<Vec<u8>, BindingError> {
    let text = strict_json(raw)?;
    let mut data: serde_json::Value = serde_json::from_str(&text).map_err(|_| "INVALID_RECORD")?;
    let obj = data.as_object_mut().ok_or("INVALID_RECORD")?;
    let mut item = obj.remove("item").ok_or("INVALID_ITEMS")?;
    if obj.contains_key("items")
        || item
            .as_object_mut()
            .ok_or("INVALID_ITEMS")?
            .insert("signature".into(), json!(Fixed([0u8; 64])))
            .is_some()
    {
        return Err("INVALID_ITEMS".into());
    }
    // Only the quoted slot enters this digest. Reuse the strict public wire decoder.
    obj.insert("items".into(), json!([item, item, item]));
    let p: Purchase = record(&serde_json::to_vec(&data).map_err(|_| "INVALID_RECORD")?)?;
    let x = &p.items[0];
    if x.slot > 2 || x.payee == p.payer || x.price.0 == 0 || x.accept_before.0 == 0 {
        return Err("INVALID_ITEMS".into());
    }
    Ok(digest::quote(&p, x).0.to_vec())
}

#[wasm_bindgen(js_name=monoWav)]
pub fn mono_wav(pcm: &[u8]) -> Result<Vec<u8>, BindingError> {
    Ok(wav::mono_file(pcm)?)
}

#[wasm_bindgen(js_name=checkRecipe)]
pub fn check_recipe(bytes: &[u8], frames: &[u32], flags: &[u32]) -> Result<(), BindingError> {
    let recipe = stemproof_audio::recipe::Recipe::parse(bytes)?;
    if recipe.kind != 0
        || flags.len() != 3
        || frames.iter().any(|&n| n > stemproof_audio::pcm::MAX as u32)
    {
        return Err("INVALID_RECIPE".into());
    }
    recipe.validate(frames.try_into().map_err(|_| "INVALID_FRAMES")?)?;
    for (i, t) in recipe.tracks.into_iter().enumerate() {
        if flags[i] > 255
            || edits(t, frames[i])
                .iter()
                .any(|&(bit, active, _)| active && flags[i] & u32::from(bit) == 0)
        {
            return Err("PERMISSION_DENIED".into());
        }
    }
    Ok(())
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Order {
    profile: String,
    purchase: Purchase,
    private_terms: [Terms; 3],
}
fn validated(bytes: &[u8], policy_bytes: &[u8]) -> Result<Order, BindingError> {
    let o: Order = record(bytes)?;
    let p = policy::validate_roster(record(policy_bytes)?)?;
    p.check(&o.purchase, &o.profile, p.first_ledger, 30)?;
    grant::validate(&o.purchase, &o.private_terms)?;
    signatures::verify_consents(&o.purchase).map_err(|_| "BAD_CONSENT")?;
    if identity::order(&o.purchase, o.private_terms[0].editor, Some(&p))
        .iter()
        .any(|f| f.status != Status::Pass)
    {
        return Err("UNRECOGNIZED_PARTICIPANT".into());
    }
    Ok(o)
}
#[wasm_bindgen(js_name=validatePolicy)]
pub fn validate_policy(policy: &[u8], validators: &[u8]) -> Result<(), BindingError> {
    policy::read(policy, validators)?;
    Ok(())
}
#[wasm_bindgen(js_name=validateOrder)]
pub fn validate_order(bytes: &[u8], policy: &[u8]) -> Result<String, BindingError> {
    Ok(hex::encode(
        digest::order(&validated(bytes, policy)?.purchase).0,
    ))
}
#[wasm_bindgen(js_name=verifySettlement)]
pub fn verify_settlement(
    bytes: &[u8],
    tx_hash: &str,
    bundle: &[u8],
    policy: &[u8],
    validators: &[u8],
) -> Result<String, BindingError> {
    let order = validated(bytes, policy)?;
    let tx: Hash = serde_json::from_value(json!(tx_hash)).map_err(|_| "INVALID_HASH")?;
    let result = settlement::verify(
        &order.purchase,
        tx,
        bundle,
        policy,
        validators,
        &order.profile,
    )?;
    Ok(json!({"ledger":result.ledger,"closeTime":result.purchased_at.to_string(),"txHash":result.tx}).to_string())
}
