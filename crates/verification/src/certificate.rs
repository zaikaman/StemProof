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
    authenticate_bounded(raw, validators, network, 4)
}
pub(crate) fn authenticate_bounded(
    raw: &[u8],
    validators: &[u8],
    network: &Network,
    max_events: usize,
) -> Result<Authenticated, Problem> {
    use Problem::*;
    use stemproof_package::limits;
    // A v2 invocation is a flat set of base64 strings with one claims
    // array and a bounded list of events. Reject large collections before serde.
    limits::json(raw, limits::PROOF, 64).map_err(|_| Limit)?;
    if validators.len() > limits::RECORD {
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
    let claims = json["claims"].as_array().ok_or(Invalid)?;
    if claims.len() > 1 {
        return Err(Claims);
    }
    if let Some(claim) = claims.first() {
        if let Some(events) = claim["events"].as_array()
            && (events.len() > max_events
                || events
                    .iter()
                    .any(|e| e.as_str().is_some_and(|s| s.len() > 4096)))
        {
            return Err(Limit);
        }
        if claim["return_value"]
            .as_str()
            .is_some_and(|s| s.len() > 4096)
        {
            return Err(Limit);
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
