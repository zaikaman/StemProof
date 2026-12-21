use serde::Deserialize;

use stemproof_package::scalars::*;
#[derive(Deserialize, serde::Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Brief {
    schema: String,
    pub campaign_id: Hash,
    pub recipient_id: Hash,
    pub label: String,
    pub use_code: u8,
    pub use_at: Decimal,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub editions: Vec<RequestedEdition>,
}
impl Brief {
    pub fn decode(raw: &[u8]) -> Result<Self, &'static str> {
        if raw.len() > stemproof_package::limits::RECORD {
            return Err("LIMIT");
        }
        let b: Self = stemproof_package::scalars::record(raw).map_err(|_| "BAD_BRIEF")?;
        if b.schema
            != if b.editions.is_empty() {
                "stemproof/brief/1"
            } else {
                "stemproof/brief/2"
            }
            || b.editions.len() > 64
            || b.editions.iter().enumerate().any(|(i, e)| {
                e.label.trim().is_empty()
                    || e.label.chars().count() > 120
                    || e.label.chars().any(char::is_control)
                    || !(1..=stemproof_audio::pcm::MAX).contains(&(e.frames as usize))
                    || b.editions[..i].iter().any(|prev| {
                        prev.edition_digest == e.edition_digest
                            || prev.label.trim() == e.label.trim()
                    })
            })
            || b.use_code != 1
            || b.use_at.0 > MAX_UTC_SECOND
            || b.label.trim().is_empty()
            || b.label.chars().count() > 120
            || b.label.chars().any(char::is_control)
        {
            return Err("BAD_BRIEF");
        }
        Ok(b)
    }
}

// External dates must fit the YYYY-MM-DD UTC representation used by reports.
// Keep them integral all the way to the comparison, never in local wall time.
pub(crate) const MAX_UTC_SECOND: u64 = 253_402_300_799;

use crate::findings::{Check, Finding, Status};

#[derive(Deserialize, serde::Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RequestedEdition {
    label: String,
    edition_digest: Hash,
    frames: u32,
    approval: Approval,
}

// The client supplies the independent specification. A saved review decision
// cannot establish the latest state of a mutable review.
#[derive(Deserialize, serde::Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
enum Approval {
    Approved,
    ChangesRequested,
    Pending,
    CurrentRequired,
}

impl Brief {
    pub(crate) fn check_edition(&self, digest: Option<Hash>, frames: usize) -> Option<Finding> {
        if self.editions.is_empty() {
            return None;
        }
        let finding = |status, code| Finding::new(Check::Edition, None, status, code);
        let Some(hash) = digest else {
            return Some(
                finding(Status::Unknown, "EDITION_UNAVAILABLE")
                    .detail("Provide the signed edition and matching backup."),
            );
        };
        let Some(e) = self.editions.iter().find(|e| e.edition_digest == hash) else {
            return Some(finding(Status::Fail, "EDITION_MISMATCH").detail("This edition is absent from the delivery specification. Request the selected export.").values(&self.editions,hash));
        };
        if frames != e.frames as usize {
            return Some(
                finding(Status::Fail, "EDITION_DURATION")
                    .detail(format!(
                        "{} requires exactly {} frames at 48 kHz.",
                        e.label, e.frames
                    ))
                    .values(e.frames, frames),
            );
        }
        let (status, reason, detail) = match e.approval {
            Approval::Approved => (
                Status::Pass,
                "EDITION_APPROVED",
                "Approved in the supplied client specification. Later changes are unknown offline.",
            ),
            Approval::ChangesRequested => (
                Status::Fail,
                "EDITION_REJECTED",
                "The client requested changes. Obtain a revised edition and specification.",
            ),
            Approval::Pending => (
                Status::Unknown,
                "EDITION_PENDING",
                "Request approval from the client.",
            ),
            Approval::CurrentRequired => (
                Status::Unknown,
                "EDITION_CURRENT_REQUIRED",
                "Check the latest client decision online. A saved decision is historical only.",
            ),
        };
        Some(
            finding(status, reason)
                .detail(format!("{} · {detail}", e.label))
                .values(e, hash),
        )
    }
}
