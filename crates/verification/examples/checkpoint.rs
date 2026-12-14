//! Authenticate a testnet checkpoint separately from any purchase.
use externalize_core::{Bundle, Network, TrustSet};
fn main() -> Result<(), Box<dyn std::error::Error>> {
    let path = std::env::args().nth(1).ok_or("expected checkpoint path")?;
    if std::fs::metadata(&path)?.len() > 20 << 20 {
        return Err("oversize".into());
    }
    let b = Bundle::from_json(&std::fs::read_to_string(path)?)?;
    let trust = TrustSet::from_toml(include_str!("../../../fixtures/trust/testnet.toml"))?;
    if b.network != Network::TESTNET || !b.claims.is_empty() {
        return Err("expected claim-free testnet checkpoint".into());
    }
    let cert = b.verify(&trust)?.ledger;
    println!(
        "ledger {} protocol {} hash {} close {} signers {}",
        cert.sequence(),
        cert.header().ledger_version,
        hex::encode(cert.hash()),
        cert.close_time(),
        cert.signers().len()
    );
    Ok(())
}
