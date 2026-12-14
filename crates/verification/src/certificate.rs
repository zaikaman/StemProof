use crate::proof_shape::Problem;
use externalize_core::{
    Bundle, CertifiedLedger, Network, TrustSet,
    bundle::{Claim, FORMAT, Verified},
};

pub struct Authenticated {
    pub(crate) bundle: Bundle,
    verified: Verified,
}
impl Authenticated {
    pub fn ledger(&self) -> &CertifiedLedger {
        &self.verified.ledger
    }
    pub fn claims(&self) -> &[(Claim, bool)] {
        &self.verified.claims
    }
}

/// Authentication alone makes no statement about a StemProof payment.
pub fn authenticate(
    raw: &[u8],
    validators: &[u8],
    network: &Network,
) -> Result<Authenticated, Problem> {
    use Problem::*;
    if raw.len() > 20 * 1024 * 1024 || validators.len() > 128 * 1024 {
        return Err(Limit);
    }
    let trust = TrustSet::from_toml(std::str::from_utf8(validators).map_err(|_| Invalid)?)
        .map_err(|_| Invalid)?;
    if trust.network().id() != network.id() {
        return Err(Network);
    }
    let text = std::str::from_utf8(raw).map_err(|_| Invalid)?;
    let json: serde_json::Value = serde_json::from_str(text).map_err(|_| Invalid)?;
    if json["format"] != FORMAT {
        return Err(Unsupported);
    }
    for field in [
        "ledger",
        "scp",
        "next_scp",
        "next_transactions",
        "results",
        "claims",
    ] {
        if json[field].is_null() {
            return Err(Missing(field));
        }
    }
    drop(json);
    let bundle = Bundle::from_json(text).map_err(|_| Invalid)?;
    if bundle.network != network.passphrase() {
        return Err(Network);
    }
    let verified = bundle.verify(&trust).map_err(|_| Invalid)?;
    Ok(Authenticated { bundle, verified })
}
