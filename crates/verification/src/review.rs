use crate::{
    agreements, backup,
    brief::Brief,
    context::Context,
    findings::*,
    identity, policy,
    reproduce::{AudioError, reproduce_with_digest},
    scope, settlement,
};
use serde::Serialize;
use serde_json::json;
use stemproof_package::manifest::Manifest;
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
    if let Some(raw) = sidecar.filter(|s| s.starts_with(b"STPF\x02")) {
        return crate::multitrack::review(wav, raw, brief_bytes, policy_bytes, validators);
    }
    if sidecar.is_none()
        && let Ok(container) = crate::rendition::read_container(wav)
        && let Some(raw) = container.embedded
        && raw.starts_with(b"STPF\x02")
    {
        return crate::multitrack::review_embedded(
            wav,
            &raw,
            brief_bytes,
            policy_bytes,
            validators,
        );
    }
    let mut findings = Vec::new();
    let policy = policy::read(policy_bytes, validators);
    let pq_policy = policy
        .as_ref()
        .ok()
        .and_then(|p| p.pq_policy)
        .unwrap_or_default();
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
    let mut frames = 0;
    let parsed = crate::rendition::read_container(wav).and_then(|container| {
        let pcm = container.pcm;
        let embedded = container.embedded;
        frames = pcm.len() / 4;
        let master_hash = stemproof_audio::pcm::stereo(&pcm)?.digest();
        context.master_digest = Some(hex::encode(master_hash));
        Ok((pcm, master_hash, embedded))
    });
    let manifest = match parsed {
        Err(e) => {
            findings.push(Finding::error(Check::Structure, e));
            if let Err(err) = policy {
                findings.push(Finding::error(Check::Settlement, err));
            }
            None
        }
        Ok((pcm, master_hash, embedded)) => match backup::select(embedded.as_deref(), sidecar) {
            Err(e) => {
                findings.push(Finding::error(Check::Structure, e));
                if let Err(err) = policy {
                    findings.push(Finding::error(Check::Settlement, err));
                }
                None
            }
            Ok(selected) => {
                let m = selected.manifest;
                let e = selected.evidence;
                context.backup_used = sidecar.is_some();
                let mut structure =
                    Finding::new(Check::Structure, None, Status::Pass, selected.code);
                if selected.code == "BACKUP_USED" {
                    structure=structure.detail("Checked against this backup. Identical stripped PCM cannot identify the original purchase.")
                }
                findings.push(structure);
                findings.push(
                    match reproduce_with_digest(&m, e.sources, &pcm, master_hash) {
                        Ok(()) => Finding::new(Check::Audio, None, Status::Pass, "PCM_MATCH"),
                        Err(AudioError::Recipe) => Finding::error(Check::Audio, "BAD_RECIPE"),
                        Err(AudioError::Master) => Finding::error(Check::Audio, "MASTER_MISMATCH")
                            .values(m.edition.master_digest, &context.master_digest),
                        Err(AudioError::Source(i)) => {
                            Finding::new(Check::Audio, Some(i), Status::Fail, "SOURCE_MISMATCH")
                                .values(
                                    m.purchase.items[i].source,
                                    stemproof_audio::pcm::mono(e.sources[i], 48000, 1)
                                        .ok()
                                        .map(|x| hex::encode(x.digest())),
                                )
                        }
                        Err(AudioError::Sample(frame, channel)) => {
                            let detail =
                                stemproof_audio::recipe::Recipe::parse(&m.edition.recipe.0)
                                    .ok()
                                    .and_then(|recipe| {
                                        let sources = [
                                            stemproof_audio::pcm::mono(e.sources[0], 48_000, 1)
                                                .ok()?,
                                            stemproof_audio::pcm::mono(e.sources[1], 48_000, 1)
                                                .ok()?,
                                            stemproof_audio::pcm::mono(e.sources[2], 48_000, 1)
                                                .ok()?,
                                        ];
                                        let diff = stemproof_audio::diff::analyze_streaming(
                                            recipe.frames as usize,
                                            &pcm,
                                            |from, to, emit| {
                                                stemproof_audio::render::stream_range(
                                                    sources,
                                                    &recipe,
                                                    from as u32,
                                                    to as u32,
                                                    emit,
                                                )
                                            },
                                        )
                                        .ok()?;
                                        Some(crate::rendition::diff_summary(&diff))
                                    })
                                    .unwrap_or_else(|| {
                                        format!(
                                            "First difference at frame {frame}, channel {channel}"
                                        )
                                    });
                            Finding::error(Check::Audio, "PCM_MISMATCH")
                                .detail(detail)
                                .values("identical PCM", json!({ "frame":frame,"channel":channel }))
                        }
                    },
                );
                findings.extend(identity::check(&m, policy.as_ref().ok()));
                let settlement = policy.and_then(|p| {
                    if e.proof.is_empty() {
                        Err("PROOF_INCOMPLETE")
                    } else {
                        settlement::verify_with_policy(
                            &m.purchase,
                            m.edition.transaction_hash,
                            e.proof,
                            &p,
                            validators,
                            &p.epoch,
                        )
                    }
                });
                findings.push(match &settlement {
                    Ok(_) => Finding::new(Check::Settlement, None, Status::Pass, "TRANSFERS_MATCH"),
                    Err(err) => Finding::error(Check::Settlement, err),
                });
                if let Ok(s) = &settlement
                    && s.smart_account.is_some()
                {
                    findings.push(Finding::new(
                        Check::Settlement,
                        None,
                        Status::Pass,
                        "DELEGATION_VALID",
                    ));
                }
                context.bind(&m, settlement.as_ref().ok());
                findings.extend(crate::pq::review_package(
                    &mut context,
                    &m.purchase,
                    m.edition.editor,
                    m.pq.as_ref(),
                    selected.trailer,
                    pq_policy,
                ));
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
        },
    };
    if let Some(b) = brief.as_ref() {
        let valid = findings.iter().all(|f| {
            !matches!(f.check, Check::Signatures | Check::Audio) || f.status == Status::Pass
        });
        findings.extend(b.check_edition(context.edition_digest.filter(|_| valid), frames));
    }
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
