//! The independent brief is the authority for intended use. A file supplies
//! only the claims being checked, never a replacement for a missing brief.
use crate::{
    agreements,
    brief::Brief,
    findings::{Check, Finding, Status, Target},
    permissions::{self, Delivery},
};
use stemproof_package::{grant, manifest::Manifest};

pub fn check(
    m: &Manifest,
    brief: Option<&Brief>,
    frames: [u32; 3],
    purchased_at: Option<u64>,
) -> Vec<Finding> {
    delivery(m, brief, frames, purchased_at, Delivery::Private)
}

pub fn delivery(
    m: &Manifest,
    brief: Option<&Brief>,
    frames: [u32; 3],
    purchased_at: Option<u64>,
    mode: Delivery,
) -> Vec<Finding> {
    evaluate(m, brief, frames, purchased_at, mode, &agreements::check(m))
}

// The review orchestrator already verified the signatures of this manifest.
// Keep this internal so callers cannot supply their own signature verdicts.
pub(crate) fn check_signed(
    m: &Manifest,
    brief: Option<&Brief>,
    frames: [u32; 3],
    purchased_at: Option<u64>,
    signatures: &[Finding],
) -> Vec<Finding> {
    evaluate(
        m,
        brief,
        frames,
        purchased_at,
        Delivery::Private,
        signatures,
    )
}

pub const SCOPE_CAMPAIGN_MISMATCH: u8 = 1;
pub const SCOPE_RECIPIENT_MISMATCH: u8 = 2;
pub const SCOPE_USE_MISMATCH: u8 = 4;
pub const SCOPE_OUT_OF_SCOPE: u8 = 8;

#[allow(clippy::too_many_arguments)]
pub fn brief_scope_mismatch_mask(
    grant_campaign: [u8; 32],
    grant_recipient: [u8; 32],
    grant_use_code: u8,
    valid_from: u64,
    valid_until: u64,
    brief_campaign: [u8; 32],
    brief_recipient: [u8; 32],
    brief_use_code: u8,
    use_at: u64,
    listening: bool,
) -> u8 {
    let mut mask = 0u8;
    if brief_campaign != grant_campaign {
        mask |= SCOPE_CAMPAIGN_MISMATCH;
    }
    if !listening && brief_recipient != grant_recipient {
        mask |= SCOPE_RECIPIENT_MISMATCH;
    }
    if brief_use_code != grant_use_code {
        mask |= SCOPE_USE_MISMATCH;
    }
    if !(valid_from..valid_until).contains(&use_at) {
        mask |= SCOPE_OUT_OF_SCOPE;
    }
    mask
}

pub(crate) fn evaluate(
    m: &Manifest,
    brief: Option<&Brief>,
    frames: [u32; 3],
    purchased_at: Option<u64>,
    mode: Delivery,
    signatures: &[Finding],
) -> Vec<Finding> {
    let mut rows = permissions::check(m, frames, mode);
    if let Err(reason) = grant::validate(&m.purchase, &m.private_terms) {
        rows.push(Finding::error(Check::Scope, reason));
    }
    for row in signatures.iter().filter(|x| x.status != Status::Pass) {
        let slot = if let Target::Slot(index) = row.target {
            Some(index)
        } else {
            None
        };
        rows.push(
            Finding::new(Check::Scope, slot, row.status, "INVALID_GRANT")
                .detail("Do not rely on this grant until its signed evidence is restored.")
                .values("valid signed evidence", row.reason),
        );
    }
    if brief.is_none() {
        rows.push(
            Finding::error(Check::Scope, "NO_BRIEF")
                .detail("Select a brief obtained independently from the client."),
        );
    }
    let first = &m.private_terms[0];
    for (slot, g) in m.private_terms.iter().enumerate() {
        let fail = |reason| Finding::new(Check::Scope, Some(slot), Status::Fail, reason);
        if purchased_at.is_some_and(|at| at < m.purchase.items[slot].valid_from.0) {
            rows.push(fail("NOT_YET_VALID"));
        }
        let deadline = m.purchase.items[slot].valid_until;
        if let Some(at) = purchased_at
            && at >= deadline.0
        {
            rows.push(
                fail("EXPIRED")
                    .detail("The purchase must precede the acceptance deadline.")
                    .values(deadline, at.to_string()),
            );
        }
        if g.valid_from.0 >= g.valid_until.0
            || g.use_code != 1
            || !(1..=stemproof_package::limits::AGREEMENT).contains(&g.agreement.len())
            || g.agreement
                .chars()
                .any(|c| c.is_control() && !matches!(c, '\t' | '\r' | '\n'))
        {
            rows.push(
                fail("INVALID_TERMS").detail(
                    "Check the use code, time window and agreement text with the musician.",
                ),
            );
        }
        if g.campaign_id != first.campaign_id
            || g.recipient_id != first.recipient_id
            || g.editor != first.editor
        {
            rows.push(
                fail("PROJECT_MISMATCH")
                    .detail("The grants must name a single campaign, recipient and editor.")
                    .values(
                        [first.campaign_id, first.recipient_id, first.editor],
                        [g.campaign_id, g.recipient_id, g.editor],
                    ),
            );
        }
        let Some(b) = brief else { continue };
        let mask = brief_scope_mismatch_mask(
            g.campaign_id.0,
            g.recipient_id.0,
            g.use_code,
            g.valid_from.0,
            g.valid_until.0,
            b.campaign_id.0,
            b.recipient_id.0,
            b.use_code,
            b.use_at.0,
            mode == Delivery::Listening,
        );
        if mask & SCOPE_CAMPAIGN_MISMATCH != 0 {
            rows.push(
                fail("CAMPAIGN_MISMATCH")
                    .detail("Select the edition licensed for the requested campaign.")
                    .values(b.campaign_id, g.campaign_id),
            );
        }
        if mask & SCOPE_RECIPIENT_MISMATCH != 0 {
            rows.push(
                fail("RECIPIENT_MISMATCH")
                    .detail("Source handoff is limited to the recipient named in the grant.")
                    .values(b.recipient_id, g.recipient_id),
            );
        }
        if mask & SCOPE_USE_MISMATCH != 0 {
            rows.push(
                fail("USE_MISMATCH")
                    .detail("The requested use differs from the grant.")
                    .values(b.use_code, g.use_code),
            );
        }
        if mask & SCOPE_OUT_OF_SCOPE != 0 {
            rows.push(
                fail("OUT_OF_SCOPE")
                    .detail("Use must be on or after the start and before the end of this grant.")
                    .values([g.valid_from, g.valid_until], b.use_at),
            );
        }
    }
    if rows.iter().all(|row| row.status == Status::Pass) {
        rows.push(
            Finding::new(Check::Scope, None, Status::Pass, "SCOPE_MATCH")
                .detail("All signed grants match the requested campaign, use and delivery."),
        );
    }
    rows
}
