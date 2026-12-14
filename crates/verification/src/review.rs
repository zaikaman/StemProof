use crate::{
    agreements, backup,
    brief::Brief,
    context::Context,
    findings::*,
    identity, policy,
    reproduce::{AudioError, reproduce},
    scope, settlement,
};
use serde::Serialize;
use serde_json::json;
use stemproof_package::{manifest::Manifest, riff};
#[derive(Debug, Serialize)]
pub struct Report {
    pub schema: &'static str,
    pub overall: Status,
    pub context: Context,
    pub findings: Vec<Finding>,
    // Available for local agreement inspection only. Never part of a machine report.
    #[serde(skip)]
    pub manifest: Option<Manifest>,
}
pub fn review(
    wav: &[u8],
    sidecar: Option<&[u8]>,
    brief_bytes: &[u8],
    policy_bytes: &[u8],
    validators: &[u8],
) -> Report {
    let mut findings = Vec::new();
    let policy = policy::read(policy_bytes, validators);
    let brief = if brief_bytes.is_empty() {
        None
    } else {
        match Brief::decode(brief_bytes) {
            Ok(b) => Some(b),
            Err(e) => {
                findings.push(Finding::error(Check::Scope, e));
                None
            }
        }
    };
    let mut context = Context::external(brief.as_ref(), policy.as_ref().ok(), policy_bytes);
    let parsed = riff::read(wav).and_then(|(pcm, embedded)| {
        context.master_digest = Some(hex::encode(stemproof_audio::pcm::stereo(pcm)?.digest()));
        backup::select(embedded, sidecar).map(|s| (pcm, s))
    });
    let manifest = match parsed {
        Err(e) => {
            findings.push(Finding::error(Check::Structure, e));
            if let Err(err) = policy {
                findings.push(Finding::error(Check::Settlement, err));
            }
            None
        }
        Ok((pcm, selected)) => {
            let m = selected.manifest;
            let e = selected.evidence;
            context.backup_used = sidecar.is_some();
            let mut structure = Finding::new(Check::Structure, None, Status::Pass, selected.code);
            if selected.code == "BACKUP_USED" {
                structure=structure.detail("Checked against this backup. Identical stripped PCM cannot identify the original purchase.")
            }
            findings.push(structure);
            findings.push(match reproduce(&m, e.sources, pcm) {
                Ok(()) => Finding::new(Check::Audio, None, Status::Pass, "PCM_MATCH"),
                Err(AudioError::Recipe) => Finding::error(Check::Audio, "BAD_RECIPE"),
                Err(AudioError::Master) => Finding::error(Check::Audio, "MASTER_MISMATCH")
                    .values(m.edition.master_digest, &context.master_digest),
                Err(AudioError::Source(i)) => {
                    Finding::new(Check::Audio, Some(i), Status::Fail, "SOURCE_MISMATCH").values(
                        m.purchase.items[i].source,
                        stemproof_audio::pcm::mono(e.sources[i], 48000, 1)
                            .ok()
                            .map(|x| hex::encode(x.digest())),
                    )
                }
                Err(AudioError::Sample(frame, channel)) => {
                    Finding::error(Check::Audio, "PCM_MISMATCH")
                        .detail(format!(
                            "First difference at frame {frame}, channel {channel}"
                        ))
                        .values("identical PCM", json!({ "frame":frame,"channel":channel }))
                }
            });
            findings.extend(identity::check(&m, policy.as_ref().ok()));
            let settlement = policy.and_then(|p| {
                if e.proof.is_empty() {
                    Err("PROOF_INCOMPLETE")
                } else {
                    settlement::verify(
                        &m.purchase,
                        m.edition.transaction_hash,
                        e.proof,
                        policy_bytes,
                        validators,
                        &p.epoch,
                    )
                }
            });
            findings.push(match &settlement {
                Ok(_) => Finding::new(Check::Settlement, None, Status::Pass, "TRANSFERS_MATCH"),
                Err(err) => Finding::error(Check::Settlement, err),
            });
            context.bind(&m, settlement.as_ref().ok());
            let signatures = agreements::check(&m);
            findings.extend(scope::check_signed(
                &m,
                brief.as_ref(),
                e.sources.map(|s| (s.len() / 2) as u32),
                settlement.ok().map(|s| s.purchased_at),
                &signatures,
            ));
            findings.extend(signatures);
            Some(m)
        }
    };
    for check in CHECKS {
        if !findings.iter().any(|f| f.check == check) {
            findings.push(Finding::error(check, "UNAVAILABLE"))
        }
    }
    findings.sort_by_key(|f| (f.check, f.target, f.reason.as_str()));
    Report {
        schema: "stemproof/review/1",
        overall: overall(&findings),
        findings,
        context,
        manifest,
    }
}
