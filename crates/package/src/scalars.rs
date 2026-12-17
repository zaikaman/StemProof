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
    let value: serde_json::Value = serde_json::from_slice(raw).map_err(|_| "INVALID_RECORD")?;
    if serde_json::to_value(&typed).map_err(|_| "INVALID_RECORD")? != value {
        return Err("INVALID_RECORD");
    }
    Ok(typed)
}
