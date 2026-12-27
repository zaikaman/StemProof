use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error};
use stellar_strkey::{Contract, ed25519::PublicKey};
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Fixed<const N: usize>(pub [u8; N]);
pub type Hash = Fixed<32>;
impl<const N: usize> Serialize for Fixed<N> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&hex::encode(self.0))
    }
}
impl<'de, const N: usize> Deserialize<'de> for Fixed<N> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let x = String::deserialize(d)?;
        if matches!(N, 1312 | 2420)
            && let Some(data) = x.strip_prefix("b64:")
        {
            let mut bytes = [0; N];
            if data.len() != N.div_ceil(3) * 4
                || STANDARD.decode_slice(data, &mut bytes).ok() != Some(N)
                || STANDARD.encode(bytes) != data
            {
                return Err(D::Error::custom("invalid compact evidence"));
            }
            return Ok(Self(bytes));
        }
        if x.len() != 2 * N || x.bytes().any(|b| b.is_ascii_uppercase()) {
            return Err(D::Error::custom("invalid hex"));
        }
        let mut a = [0; N];
        hex::decode_to_slice(x, &mut a).map_err(D::Error::custom)?;
        Ok(Self(a))
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Decimal(pub u64);
impl Serialize for Decimal {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.collect_str(&self.0)
    }
}
impl<'de> Deserialize<'de> for Decimal {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let x = String::deserialize(d)?;
        let n = x.parse::<u64>().map_err(D::Error::custom)?;
        if x != n.to_string() {
            return Err(D::Error::custom("noncanonical integer"));
        }
        Ok(Self(n))
    }
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Address<const C: bool>(pub [u8; 32]);
impl<const C: bool> Address<C> {
    pub fn encoded(&self) -> String {
        if C {
            format!("{}", Contract(self.0))
        } else {
            format!("{}", PublicKey(self.0))
        }
    }
}
impl<const C: bool> Serialize for Address<C> {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.encoded())
    }
}
impl<'de, const C: bool> Deserialize<'de> for Address<C> {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let x = String::deserialize(d)?;
        let a = Self(if C {
            Contract::from_string(&x).map_err(D::Error::custom)?.0
        } else {
            PublicKey::from_string(&x).map_err(D::Error::custom)?.0
        });
        if x != a.encoded() {
            return Err(D::Error::custom("address"));
        }
        Ok(a)
    }
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum Schema {
    #[serde(rename = "stemproof/manifest/2")]
    Package,
}

/// Decode directly into deny_unknown_fields records first so duplicate keys
/// cannot disappear into a map. Require named objects even though Serde
/// also accepts positional sequences for Rust structs.
pub fn record<T: serde::de::DeserializeOwned + Serialize>(raw: &[u8]) -> Result<T, &'static str> {
    crate::limits::json(raw, crate::limits::RECORD, crate::limits::RECORD)?;
    let typed: T = serde_json::from_slice(raw).map_err(|_| "INVALID_RECORD")?;
    let mut value: serde_json::Value = serde_json::from_slice(raw).map_err(|_| "INVALID_RECORD")?;
    // Keep the duplicate-field and named-record checks for both historical
    // hex and compact v4 wire values. Only typed, fixed-size PQ fields vary.
    if raw.windows(4).any(|w| w == b"b64:") {
        fn expand(value: &mut serde_json::Value) {
            if let Some(s) = value.as_str().and_then(|s| s.strip_prefix("b64:"))
                && let Ok(bytes) = STANDARD.decode(s)
            {
                *value = serde_json::Value::String(hex::encode(bytes));
            }
        }
        let purchase = if value.get("purchase").is_some() {
            &mut value["purchase"]
        } else {
            &mut value
        };
        if let Some(keys) = purchase
            .get_mut("inlinePqKeys")
            .and_then(|v| v.as_array_mut())
        {
            keys.iter_mut().for_each(expand);
        }
        if let Some(items) = purchase.get_mut("items").and_then(|v| v.as_array_mut()) {
            for item in items {
                if let Some(sig) = item.get_mut("pqSig") {
                    expand(sig);
                }
            }
        }
    }
    if serde_json::to_value(&typed).map_err(|_| "INVALID_RECORD")? != value {
        return Err("INVALID_RECORD");
    }
    Ok(typed)
}

/// A classic account or CAP-84 contract. The redundant wire ID is checked independently.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Payee(pub [u8; 32], pub Option<u64>);
impl From<Address<false>> for Payee {
    fn from(a: Address<false>) -> Self {
        Self(a.0, None)
    }
}
impl PartialEq<Address<false>> for Payee {
    fn eq(&self, a: &Address<false>) -> bool {
        self.1.is_none() && self.0 == a.0
    }
}
impl Payee {
    pub fn encoded(&self) -> String {
        match self.1 {
            Some(id) => format!(
                "{}",
                stellar_strkey::MuxedContract {
                    contract_id: self.0,
                    id
                }
            ),
            None => Address::<false>(self.0).encoded(),
        }
    }
}
impl Serialize for Payee {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(&self.encoded())
    }
}
impl<'de> Deserialize<'de> for Payee {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        let text = String::deserialize(d)?;
        let value = if text.starts_with('W') {
            let w = stellar_strkey::MuxedContract::from_string(&text).map_err(D::Error::custom)?;
            Self(w.contract_id, Some(w.id))
        } else {
            Self(
                PublicKey::from_string(&text).map_err(D::Error::custom)?.0,
                None,
            )
        };
        if value.encoded() != text {
            return Err(D::Error::custom("Noncanonical destination"));
        }
        Ok(value)
    }
}
