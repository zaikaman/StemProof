use crate::{certificate::*, envelope, policy, proof_shape::*, transfers};
use externalize_core::{Network, bundle::Claim, inclusion};
use stemproof_package::{
    digest,
    grant::{self, Purchase},
    scalars::*,
    signatures,
};
#[derive(Debug)]
pub struct Settlement {
    pub ledger: u32,
    pub purchased_at: u64,
    pub tx: Hash,
    pub transfers: [(Address<false>, u64); 3],
}
pub fn verify(
    p: &Purchase,
    tx: Hash,
    raw: &[u8],
    policy_bytes: &[u8],
    validators: &[u8],
    epoch: &str,
) -> Result<Settlement, &'static str> {
    let policy = policy::read(policy_bytes, validators)?;
    verify_with_policy(p, tx, raw, &policy, validators, epoch)
}
pub(crate) fn verify_with_policy(
    p: &Purchase,
    tx: Hash,
    raw: &[u8],
    policy: &policy::Policy,
    validators: &[u8],
    epoch: &str,
) -> Result<Settlement, &'static str> {
    let proof = authenticate(raw, validators, &policy.network()).map_err(reason)?;
    policy.check(
        p,
        epoch,
        proof.ledger().sequence(),
        proof.ledger().header().ledger_version,
    )?;
    bind(p, tx, &proof, &policy.network())?;
    Ok(Settlement {
        ledger: proof.ledger().sequence(),
        purchased_at: proof.ledger().close_time(),
        tx,
        transfers: p.items.each_ref().map(|x| (x.payee, x.price.0)),
    })
}
pub fn verify_licenses(
    p: &grant::LicenseOrder,
    tx: Hash,
    raw: &[u8],
    policy: &policy::Policy,
    validators: &[u8],
) -> Result<(u32, u64), &'static str> {
    grant::public(p)?;
    let proof = authenticate_bounded(raw, validators, &policy.network(), p.items.len() + 1)
        .map_err(reason)?;
    let ledger = proof.ledger();
    policy.check(
        p,
        &policy.epoch,
        ledger.sequence(),
        ledger.header().ledger_version,
    )?;
    bind(p, tx, &proof, &policy.network())?;
    Ok((ledger.sequence(), ledger.close_time()))
}
fn reason(e: Problem) -> &'static str {
    match e {
        Problem::Missing(_) => "PROOF_INCOMPLETE",
        Problem::Unsupported => "UNSUPPORTED_VERSION",
        Problem::Network => "NETWORK_MISMATCH",
        _ => "INVALID_PROOF",
    }
}
fn bind<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    tx: Hash,
    proof: &Authenticated,
    n: &Network,
) -> Result<(), &'static str> {
    grant::public(p)?;
    signatures::verify_standing_grants(p).map_err(|_| "BAD_GRANT")?;
    if complete(proof).map_err(reason)? != tx.0 {
        return Err("WRONG_ORDER");
    }
    let ledger = proof.ledger();
    if p.items
        .as_ref()
        .iter()
        .any(|x| ledger.close_time() < x.valid_from.0)
    {
        return Err("NOT_YET_VALID");
    }
    if p.items
        .as_ref()
        .iter()
        .any(|x| ledger.close_time() >= x.valid_until.0)
    {
        return Err("EXPIRED");
    }
    let transactions = proof
        .bundle
        .transactions
        .as_ref()
        .ok_or("PROOF_INCOMPLETE")?;
    let set = inclusion::verify_transactions(n, ledger.header(), &transactions.0)
        .map_err(|_| "INVALID_TXSET")?;
    let mut found = set.iter().filter(|(h, _)| *h == tx.0);
    let (_, env) = found.next().ok_or("WRONG_ORDER")?;
    if found.next().is_some()
        || env.hash(n.id()).map_err(|_| "INVALID_TX")? != tx.0
        || !envelope::matches(p, env, ledger.close_time())
    {
        return Err("WRONG_ORDER");
    }
    let Claim::Invocation {
        return_value,
        events,
        ..
    } = &proof.claims()[0].0
    else {
        return Err("INVALID_PROOF");
    };
    if return_value.0 != transfers::bytes(&digest::order(p).0) {
        return Err("WRONG_RETURN");
    }
    let paid_count = p
        .items
        .as_ref()
        .iter()
        .filter(|x| x.payee != p.payer)
        .count();
    if events.len() != paid_count + 1 {
        return Err("PAYOUT_MISMATCH");
    }
    transfers::check(p, &events.iter().map(|x| x.0.clone()).collect::<Vec<_>>())
}
