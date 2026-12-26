//! Recognition is separate from signature validity. Only a reviewed snapshot
//! can attach a participant name to a public key.
use crate::{
    findings::{Check, Finding, Status},
    policy::{Policy, Role},
};
use stemproof_package::{
    manifest::Manifest,
    scalars::{Hash, Payee},
};

pub fn check(m: &Manifest, policy: Option<&Policy>) -> Vec<Finding> {
    order(&m.purchase, m.edition.editor, policy)
}

pub fn order<I: stemproof_package::grant::OrderItems>(
    purchase: &stemproof_package::grant::Purchase<I>,
    editor: Hash,
    policy: Option<&Policy>,
) -> Vec<Finding> {
    let mut findings = Vec::with_capacity(4);
    for (i, item) in purchase.items.as_ref().iter().enumerate() {
        findings.push(resolve(
            policy,
            Some(i),
            item.musician,
            Some(item.payee),
            item.payee,
        ));
        // Each key resolves to at most one musician in a validated snapshot.
        // Reusing that key or destination across slots is independently visible,
        // even if the roster is missing or the receipt cannot be checked.
        if I::MULTI {
            continue;
        }
        let prior = &purchase.items.as_ref()[..i];
        if prior.iter().any(|x| {
            x.musician == item.musician
                && !(x.payee == purchase.payer && item.payee == purchase.payer)
        }) {
            findings.push(
                Finding::new(
                    Check::Recognition,
                    Some(i),
                    Status::Fail,
                    "DUPLICATE_MUSICIAN",
                )
                .values("distinct musician key", item.musician)
                .detail(
                    "An earlier slot names this musician. Request three distinct contributors.",
                ),
            );
        }
        if prior
            .iter()
            .any(|x| x.payee == item.payee && item.payee != purchase.payer)
        {
            findings.push(Finding::new(Check::Recognition, Some(i), Status::Fail, "DUPLICATE_PAYOUT")
                .values("distinct payout account", item.payee)
                .detail("An earlier slot pays this account. Request independently confirmed destinations."));
        }
    }
    findings.push(resolve(policy, None, editor, None, purchase.payer.into()));
    findings
}

fn resolve(
    policy: Option<&Policy>,
    slot: Option<usize>,
    key: Hash,
    payee: Option<Payee>,
    wallet: Payee,
) -> Finding {
    let role = if slot.is_some() {
        Role::Musician
    } else {
        Role::Editor
    };
    let signer = policy.and_then(|p| {
        p.signers
            .iter()
            .find(|s| s.role == role && s.public_key == key)
    });
    match signer {
        None if policy.is_some() && wallet.1.is_none() && key.0 == wallet.0 => {
            Finding::new(Check::Recognition, slot, Status::Pass, "WALLET_VERIFIED")
                .values(wallet, key)
                .detail(if slot.is_some() {
                    "Musician key matches the on-chain payout Stellar account"
                } else {
                    "Editor key matches the paying Stellar account"
                })
        }
        None => {
            let code = if policy.is_none() {
                "NO_POLICY"
            } else {
                "UNKNOWN_SIGNER"
            };
            Finding::new(Check::Recognition, slot, Status::Unknown, code)
                .values(None::<Hash>, key)
                .detail(if slot.is_some() {
                    "No trusted musician binding for this key"
                } else {
                    "No trusted editor binding for this key"
                })
        }
        Some(s) if s.payout != payee => {
            Finding::new(Check::Recognition, slot, Status::Fail, "PAYOUT_MISMATCH")
                .values(s.payout, payee)
                .detail("The destination differs from this musician's approved account")
        }
        Some(s) => Finding::new(Check::Recognition, slot, Status::Pass, "PASS")
            .values(s.public_key, key)
            .detail(if slot.is_some() {
                "Musician key and payout match the policy"
            } else {
                "Editor key matches the policy"
            }),
    }
}
