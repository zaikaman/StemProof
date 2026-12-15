use serde::Deserialize;

use stemproof_package::scalars::*;
#[derive(Deserialize, serde::Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Brief {
    schema: String,
    pub campaign_id: Hash,
    pub recipient_id: Hash,
    pub label: String,
    pub use_code: u8,
    pub use_at: Decimal,
}
impl Brief {
    pub fn decode(raw: &[u8]) -> Result<Self, &'static str> {
        if raw.len() > stemproof_package::limits::RECORD {
            return Err("LIMIT");
        }
        let b: Self = stemproof_package::scalars::record(raw).map_err(|_| "BAD_BRIEF")?;
        if b.schema != "stemproof/brief/1"
            || b.use_code != 1
            || b.use_at.0 > MAX_UTC_SECOND
            || b.label.trim().is_empty()
            || b.label.chars().count() > 120
            || b.label.chars().any(char::is_control)
        {
            return Err("BAD_BRIEF");
        }
        Ok(b)
    }
}

// External dates must fit the YYYY-MM-DD UTC representation used by reports.
// Keep them integral all the way to the comparison, never in local wall time.
pub(crate) const MAX_UTC_SECOND: u64 = 253_402_300_799;
