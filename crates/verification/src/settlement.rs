use crate::{certificate::*, envelope, policy, proof_shape::*, transfers};
use externalize_core::{bundle::Claim, inclusion};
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
    pub transfers: [(Payee, u64); 3],
    pub smart_account: Option<String>,
    pub delegate_id: Option<String>,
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
    let delegation = bind(p, tx, &proof, policy)?;
    Ok(Settlement {
        ledger: proof.ledger().sequence(),
        purchased_at: proof.ledger().close_time(),
        tx,
        transfers: p.items.each_ref().map(|x| (x.payee, x.price.0)),
        smart_account: delegation.as_ref().map(|d| d.smart_account.clone()),
        delegate_id: delegation.and_then(|d| d.delegate_id),
    })
}
pub(crate) struct LicenseSettlement {
    pub ledger: u32,
    pub purchased_at: u64,
    pub smart_account: Option<String>,
    pub delegate_id: Option<String>,
}
pub(crate) fn verify_licenses_detail(
    p: &grant::LicenseOrder,
    tx: Hash,
    raw: &[u8],
    policy: &policy::Policy,
    validators: &[u8],
) -> Result<LicenseSettlement, &'static str> {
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
    let delegation = bind(p, tx, &proof, policy)?;
    Ok(LicenseSettlement {
        ledger: ledger.sequence(),
        purchased_at: ledger.close_time(),
        smart_account: delegation.as_ref().map(|d| d.smart_account.clone()),
        delegate_id: delegation.and_then(|d| d.delegate_id),
    })
}
pub fn verify_licenses(
    p: &grant::LicenseOrder,
    tx: Hash,
    raw: &[u8],
    policy: &policy::Policy,
    validators: &[u8],
) -> Result<(u32, u64), &'static str> {
    let s = verify_licenses_detail(p, tx, raw, policy, validators)?;
    Ok((s.ledger, s.purchased_at))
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
    policy: &policy::Policy,
) -> Result<Option<crate::delegation::DelegationOutcome>, &'static str> {
    let n = policy.network();
    // An independently supplied policy can narrow the ledger window, but
    // cannot rename a checkout or assign it a different executable.
    // check-sdk.mjs checks these offline pins against the app registry.
    let pins: Vec<(&str, Address<true>, Hash, u32)> =
        serde_json::from_str(include_str!("testnet.json")).map_err(|_| "BAD_POLICY")?;
    if n.id() != externalize_core::Network::testnet().id()
        || !pins.iter().any(|&(epoch, contract, wasm, first)| {
            epoch == policy.epoch
                && contract == p.checkout
                && wasm == policy.deployment_wasm_hash
                && proof.ledger().sequence() >= first
        })
    {
        return Err("POLICY_MISMATCH");
    }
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
    let set = inclusion::verify_transactions(&n, ledger.header(), &transactions.0)
        .map_err(|_| "INVALID_TXSET")?;
    let mut found = set.iter().filter(|(h, _)| *h == tx.0);
    let (_, env) = found.next().ok_or("WRONG_ORDER")?;
    if found.next().is_some()
        || env.hash(n.id()).map_err(|_| "INVALID_TX")? != tx.0
        || !envelope::matches(p, env, ledger.close_time())
    {
        return Err("WRONG_ORDER");
    }
    let smart_auth = envelope::smart_account_auth(env);
    let payer_is_contract = smart_auth.is_some();
    let delegation = if let Some(entry) = smart_auth {
        let total: i128 = p
            .items
            .as_ref()
            .iter()
            .filter(|x| x.payee != p.payer)
            .map(|x| i128::from(x.price.0))
            .sum();
        let delegate_pk = crate::delegation::extract_delegate_pubkey(entry);
        let pinned = policy.delegation_policy(p.payer.0, delegate_pk);
        Some(crate::delegation::verify_auth_entry(
            n.id(),
            ledger.sequence(),
            ledger.close_time(),
            p.checkout.0,
            total,
            entry,
            pinned.as_ref(),
        )?)
    } else {
        None
    };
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
    transfers::check_for(
        p,
        &events.iter().map(|x| x.0.clone()).collect::<Vec<_>>(),
        payer_is_contract,
    )?;
    Ok(delegation)
}

pub(crate) fn confidential(
    p: &grant::LicenseOrder,
    raw: &[u8],
    transfer: &[u8],
    zk: Option<&[u8]>,
    expected: &[stellar_xdr::ContractEvent; 2],
    digest: Hash,
) -> Option<([u8; 32], u32)> {
    let network = externalize_core::Network::new(externalize_core::Network::TESTNET);
    if network.id() != p.network_id.0 {
        return None;
    }
    let proof = authenticate_bounded(
        raw,
        include_bytes!("../../../fixtures/trust/validators.toml"),
        &network,
        2,
    )
    .ok()?;
    let tx = complete(&proof).ok()?;
    let ledger = proof.ledger();
    let close = ledger.close_time();
    if ledger.header().ledger_version != 30
        || close < p.items[0].valid_from.0
        || close >= p.items[0].valid_until.0
    {
        return None;
    }
    let set = inclusion::verify_transactions(
        &network,
        ledger.header(),
        &proof.bundle.transactions.as_ref()?.0,
    )
    .ok()?;
    let mut hits = set.iter().filter(|(h, _)| *h == tx);
    let (_, env) = hits.next()?;
    if hits.next().is_some()
        || env.hash(network.id()).ok()? != tx
        || !envelope::matches_payload(p, env, close, Some(transfer), zk)
    {
        return None;
    }
    let Claim::Invocation {
        return_value,
        events,
        ..
    } = &proof.claims()[0].0
    else {
        return None;
    };
    if return_value.0 != transfers::bytes(&digest.0)
        || events.len() != 2
        || events.iter().zip(expected).any(|(a, b)| &a.0 != b)
    {
        return None;
    }
    Some((tx, ledger.sequence()))
}

#[cfg(test)]
#[path = "../tests/internal/zk_statement.rs"]
mod zk_statement;
