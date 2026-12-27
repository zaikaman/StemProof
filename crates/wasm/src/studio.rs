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

#[wasm_bindgen(js_name=monoWav)]
pub fn mono_wav(pcm: &[u8]) -> Result<Vec<u8>, BindingError> {
    Ok(wav::mono_file(pcm)?)
}

#[wasm_bindgen(js_name=checkRecipe)]
pub fn check_recipe(bytes: &[u8], frames: &[u32], flags: &[u32]) -> Result<(), BindingError> {
    let recipe = stemproof_audio::recipe::Recipe::parse(bytes)?;
    if (recipe.kind == 1 && flags.iter().any(|f| f & 64 == 0))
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
    let p = policy::validate_roster(policy::decode(policy_bytes)?)?;
    p.check(&o.purchase, &o.profile, p.first_ledger, 30)?;
    grant::validate(&o.purchase, &o.private_terms)?;
    signatures::verify_standing_grants(&o.purchase).map_err(|_| "BAD_GRANT")?;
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

/// Bounded public-settlement verifier for server/client recovery without private terms.
#[wasm_bindgen(js_name=verifyPublicSettlement)]
pub fn verify_public_settlement(
    purchase_bytes: &[u8],
    profile: &str,
    tx_hash: &str,
    bundle: &[u8],
    policy_bytes: &[u8],
    validators: &[u8],
    multitrack: bool,
) -> Result<String, BindingError> {
    if profile.is_empty() || profile.len() > 64 {
        return Err("BAD_POLICY".into());
    }
    if bundle.is_empty() || bundle.len() > stemproof_package::limits::PROOF {
        return Err("LIMIT".into());
    }
    if policy_bytes.len() > stemproof_package::limits::RECORD
        || validators.len() > stemproof_package::limits::RECORD
    {
        return Err("LIMIT".into());
    }
    let tx: Hash = serde_json::from_value(json!(tx_hash)).map_err(|_| "INVALID_HASH")?;
    let parsed_policy = policy::read(policy_bytes, validators)?;
    if parsed_policy.epoch != profile {
        return Err("POLICY_MISMATCH".into());
    }
    if multitrack {
        let p: stemproof_package::grant::LicenseOrder = record(purchase_bytes)?;
        let result =
            settlement::verify_licenses_detail(&p, tx, bundle, &parsed_policy, validators)?;
        Ok(json!({
            "ledger": result.ledger,
            "closeTime": result.purchased_at.to_string(),
            "smartAccount": result.smart_account,
            "delegateId": result.delegate_id,
            "txHash": tx,
            "orderDigest": hex::encode(digest::order(&p).0),
        })
        .to_string())
    } else {
        let p: Purchase = record(purchase_bytes)?;
        let result = settlement::verify(&p, tx, bundle, policy_bytes, validators, profile)?;
        Ok(json!({
            "ledger": result.ledger,
            "closeTime": result.purchased_at.to_string(),
            "txHash": result.tx,
            "orderDigest": hex::encode(digest::order(&p).0),
        })
        .to_string())
    }
}
