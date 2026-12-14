use crate::certificate::Authenticated;
use externalize_core::bundle::Claim;
#[derive(Debug, PartialEq, Eq)]
pub enum Problem {
    Missing(&'static str),
    Unsupported,
    Invalid,
    Network,
    Limit,
    Claims,
}

pub fn complete(proof: &Authenticated) -> Result<[u8; 32], Problem> {
    let tx = match proof.claims() {
        [] => return Err(Problem::Missing("invocation")),
        [
            (
                Claim::Invocation {
                    op_index: 0,
                    tx_hash,
                    ..
                },
                true,
            ),
        ] => tx_hash.0,
        _ => return Err(Problem::Claims),
    };
    if proof.bundle.transactions.is_none() {
        return Err(Problem::Missing("transactions"));
    }
    Ok(tx)
}
