use crate::{
    edition::Edition,
    grant::{Purchase, Terms},
    scalars::Schema,
};
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub schema: Schema,
    pub purchase: Purchase,
    pub private_terms: [Terms; 3],
    pub edition: Edition,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pq: Option<crate::pq_tables::PqManifestRef>,
}
impl Manifest {
    pub fn decode(b: &[u8]) -> Result<Self, &'static str> {
        if crate::limits::json(b, crate::limits::RECORD, crate::limits::RECORD).is_err() {
            return Err("MANIFEST_LIMIT");
        }
        // Typed records deny unknown fields. The deepest legal path has four containers.
        let m: Self = crate::scalars::record(b).map_err(|_| "BAD_MANIFEST")?;
        stemproof_audio::recipe::Recipe::parse(&m.edition.recipe.0)?;
        Ok(m)
    }
    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        let b = serde_json::to_vec(self).map_err(|_| "BAD_MANIFEST")?;
        Self::decode(&b)?;
        Ok(b)
    }
}
