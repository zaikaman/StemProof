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
        if b.campaign_id != g.campaign_id {
            rows.push(
                fail("CAMPAIGN_MISMATCH")
                    .detail("Select the edition licensed for the requested campaign.")
                    .values(b.campaign_id, g.campaign_id),
            );
        }
        if mode != Delivery::Listening && b.recipient_id != g.recipient_id {
            rows.push(
                fail("RECIPIENT_MISMATCH")
                    .detail("Source handoff is limited to the recipient named in the grant.")
                    .values(b.recipient_id, g.recipient_id),
            );
        }
        if b.use_code != g.use_code {
            rows.push(
                fail("USE_MISMATCH")
                    .detail("The requested use differs from the grant.")
                    .values(b.use_code, g.use_code),
            );
        }
        if !(g.valid_from.0..g.valid_until.0).contains(&b.use_at.0) {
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
