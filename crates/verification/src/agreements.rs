//! Keep the three independent claims apart. The private preimage can change
//! without changing a single byte of the signed public order.
use crate::findings::{Check, Finding, Status};
use stemproof_package::{digest, manifest::Manifest, signatures};

pub(crate) fn grants(m: &Manifest) -> Vec<Finding> {
    let order = digest::order(&m.purchase);
    let mut rows = Vec::with_capacity(7);
    for (slot, (item, grant)) in m.purchase.items.iter().zip(&m.private_terms).enumerate() {
        let terms = digest::terms(grant);
        let commitment = if terms == item.terms {
            Finding::new(Check::Signatures, Some(slot), Status::Pass, "TERMS_MATCH")
                .detail("The original UTF-8 agreement and permissions match the committed terms.")
        } else {
            Finding::new(Check::Signatures, Some(slot), Status::Fail, "TERMS_CHANGED")
                .detail("The private grant differs from the order. Request the original agreement and permissions.")
        };
        rows.push(commitment.values(item.terms, terms));
        let msg = digest::consent(order, slot as u8);
        let valid = signatures::verify_musician(item, msg, item.signature, false).is_ok();
        let consent = if valid {
            Finding::new(Check::Signatures, Some(slot), Status::Pass, "CONSENT_VALID")
                .detail("The musician signed this ordered purchase and slot.")
        } else {
            Finding::new(Check::Signatures, Some(slot), Status::Fail, "BAD_CONSENT").detail(
                "The musician signature does not verify. Request consent for this exact order.",
            )
        };
        rows.push(consent.values(true, valid));
    }
    rows
}

pub fn check(m: &Manifest) -> Vec<Finding> {
    let mut rows = grants(m);
    let valid = m.edition.verify(&m.purchase).is_ok();
    let edition = if valid {
        Finding::new(Check::Signatures, None, Status::Pass, "EDITION_VALID")
            .detail("The editor signature verifies for this edition.")
    } else {
        Finding::new(
            Check::Signatures,
            None,
            Status::Fail,
            "BAD_EDITION_SIGNATURE",
        )
        .detail("The editor signature does not verify. Request the unchanged signed edition.")
    };
    rows.push(edition.values(true, valid));
    rows
}

// Authorization is independent of mathematical validity or policy recognition.
pub(crate) fn editor_binding(m: &Manifest, slot: usize) -> Option<Finding> {
    let approved = m.private_terms[slot].editor;
    (approved != m.edition.editor).then(|| {
        Finding::new(Check::Scope, Some(slot), Status::Fail, "WRONG_EDITOR")
            .detail("This grant authorizes a different editor. Request a signed edition from that editor.")
            .values(approved, m.edition.editor)
    })
}
