use crate::{
    digest,
    grant::{Purchase, Terms},
    scalars::*,
    signatures,
};
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edition {
    pub transaction_hash: Hash,
    pub editor: Hash,
    pub recipe: Fixed<57>,
    pub master_digest: Hash,
    pub signature: Fixed<64>,
}
impl Edition {
    pub fn digest(&self, p: &Purchase) -> Hash {
        digest::hash(
            "edition",
            &[
                &digest::order(p).0,
                &self.transaction_hash.0,
                &self.editor.0,
                &self.recipe.0,
                &self.master_digest.0,
            ],
        )
    }
    pub fn verify(&self, p: &Purchase) -> Result<(), &'static str> {
        signatures::verify(self.editor, self.digest(p), self.signature)
            .or_else(|_| {
                signatures::verify(
                    self.editor,
                    signatures::wallet_message(self.digest(p), "sign edition"),
                    self.signature,
                )
            })
            .map_err(|_| "BAD_EDITION_SIGNATURE")
    }
    pub fn matches_initial(&self, terms: &[Terms; 3]) -> bool {
        if terms.iter().all(|t| t.flags & 64 != 0) {
            terms.iter().all(|t| t.initial_recipe.is_none())
        } else {
            self.recipe.0[1] == 0 && terms.iter().all(|t| t.initial_recipe == Some(self.recipe))
        }
    }
}
