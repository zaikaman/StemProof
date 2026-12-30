//! Signed rendition verification (`stemproof/rendition/1`) and shared container reader.

use crate::{
    findings::*,
    review::{Report, review as review_canonical},
};
use serde_json::{Value, json};
use std::borrow::Cow;
use stemproof_audio::{
    diff::{AudioDiff, DiffKind},
    flac, ingest,
    recipe::Recipe,
    render::render as render_v1,
};
use stemproof_package::{
    evidence::Evidence,
    flac_evidence,
    manifest::Manifest as ManifestV1,
    multitrack::Sidecar,
    rendition::{Rendition, TransformKind, delivery_file_digest, sniff_container},
    riff,
};

pub struct ContainerAudio<'a> {
    pub pcm: Cow<'a, [u8]>,
    pub embedded: Option<Cow<'a, [u8]>>,
}

/// Read canonical 48 kHz stereo PCM16 and optional embedded `stpf` evidence from WAV or FLAC.
/// Zero-copy for RIFF WAV containers.
pub fn read_container(bytes: &[u8]) -> Result<ContainerAudio<'_>, &'static str> {
    if bytes.starts_with(b"fLaC") {
        let (pcm, raw_evidence) = flac::decode_canonical_stereo(bytes)?;
        let validated = match raw_evidence {
            Some(_) => flac_evidence::read(bytes)?,
            None => None,
        };
        return Ok(ContainerAudio {
            pcm: Cow::Owned(pcm),
            embedded: validated.map(Cow::Owned),
        });
    }
    let (pcm, embedded) = riff::read(bytes)?;
    Ok(ContainerAudio {
        pcm: Cow::Borrowed(pcm),
        embedded: embedded.map(Cow::Borrowed),
    })
}

pub fn diff_json(diff: &AudioDiff) -> Value {
    json!({
        "kind": diff.kind.as_str(),
        "expectedFrames": diff.expected_frames,
        "actualFrames": diff.actual_frames,
        "frameDelta": diff.frame_delta,
        "changedSamples": diff.changed_samples,
        "maxAbsDiff": diff.max_abs_diff,
        "rmsDiff": diff.rms_diff,
        "snrDb": diff.snr_db,
        "estimatedGainDb": diff.estimated_gain_db,
        "clippedSamples": diff.clipped_samples,
        "bestLagFrames": diff.best_lag_frames,
        "correlation": diff.correlation,
        "firstDiffFrame": diff.first_diff_frame,
        "firstDiffChannel": diff.first_diff_channel,
    })
}

pub fn diff_summary(diff: &AudioDiff) -> String {
    match diff.kind {
        DiffKind::ExactTrimOrShift => format!(
            "Master mismatch (exact_trim_or_shift: frame delta {}, shift {} frames, overlapping PCM identical); exact PCM verification failed.",
            diff.frame_delta, diff.best_lag_frames
        ),
        DiffKind::SampleEdit => format!(
            "Master mismatch (sample_edit: {} changed samples, max diff {}, first at frame {} ch {}); exact PCM verification failed.",
            diff.changed_samples,
            diff.max_abs_diff,
            diff.first_diff_frame.unwrap_or(0),
            diff.first_diff_channel.unwrap_or(0)
        ),
        DiffKind::UniformGain => format!(
            "Master mismatch (uniform_gain: {:+.2} dB, r={:.6}, clipped {}); exact PCM verification failed.",
            diff.estimated_gain_db.unwrap_or(0.0),
            diff.correlation,
            diff.clipped_samples
        ),
        DiffKind::LossyOrProcessing => format!(
            "Master mismatch (lossy_or_processing: r={:.6}, SNR {} dB, shift {} frames, frame delta {}); exact PCM verification failed.",
            diff.correlation,
            diff.snr_db
                .map(|v| format!("{v:.2}"))
                .unwrap_or_else(|| "n/a".into()),
            diff.best_lag_frames,
            diff.frame_delta
        ),
        DiffKind::DifferentAudio => format!(
            "Master mismatch (different_audio: r={:.4}, frame delta {}); exact PCM verification failed.",
            diff.correlation, diff.frame_delta
        ),
        DiffKind::Identical => "Master digest mismatch despite identical PCM.".into(),
    }
}

struct ParentInfo {
    master_wav: Vec<u8>,
    expected_pcm: Vec<u8>,
    edition_digest: [u8; 32],
    master_digest: [u8; 32],
    editor: [u8; 32],
    grant_flags: Vec<u16>,
}

fn reconstruct_parent(backup: &[u8]) -> Result<ParentInfo, &'static str> {
    if backup.starts_with(b"STPF\x02") {
        let side = Sidecar::decode(backup)?;
        let recipe = side.manifest.recipe()?;
        let (expected_pcm, _) = recipe.render(&side.sources)?;
        let master_wav = riff::write(&expected_pcm, None)?;
        let edition_digest = side.manifest.edition_digest()?.0;
        let master_digest = side.manifest.edition.master_digest.0;
        let editor = side.manifest.edition.editor.0;
        let grant_flags = side
            .manifest
            .private_terms
            .iter()
            .map(|t| t.flags)
            .collect();
        return Ok(ParentInfo {
            master_wav,
            expected_pcm,
            edition_digest,
            master_digest,
            editor,
            grant_flags,
        });
    }
    if backup.starts_with(b"STPF\x01\0") {
        let ev = Evidence::parse_with_trailer(backup)?.0;
        let m = ManifestV1::decode(ev.manifest)?;
        let recipe = Recipe::parse(&m.edition.recipe.0)?;
        let sources = [
            stemproof_audio::pcm::mono(ev.sources[0], 48_000, 1)?,
            stemproof_audio::pcm::mono(ev.sources[1], 48_000, 1)?,
            stemproof_audio::pcm::mono(ev.sources[2], 48_000, 1)?,
        ];
        let expected_pcm = render_v1(sources, &recipe)?;
        let master_wav = riff::write(&expected_pcm, None)?;
        let edition_digest = m.edition.digest(&m.purchase).0;
        let master_digest = m.edition.master_digest.0;
        let editor = m.edition.editor.0;
        let grant_flags = m.private_terms.iter().map(|t| t.flags).collect();
        return Ok(ParentInfo {
            master_wav,
            expected_pcm,
            edition_digest,
            master_digest,
            editor,
            grant_flags,
        });
    }
    Err("BAD_STPF")
}

/// Verify a signed derived delivery rendition (`stemproof/rendition/1`) against its parent
/// `.stpf` evidence backup, independent campaign brief, and trust policy/validators.
pub fn review(
    delivery: &[u8],
    backup: &[u8],
    rendition_bytes: &[u8],
    brief_bytes: &[u8],
    policy_bytes: &[u8],
    validators: &[u8],
) -> Report {
    let rendition = match Rendition::decode(rendition_bytes) {
        Ok(r) => r,
        Err(code) => {
            let mut report =
                review_canonical(&[], Some(backup), brief_bytes, policy_bytes, validators);
            report.findings.retain(|f| f.check != Check::Structure);
            report.findings.push(Finding::error(Check::Structure, code));
            report
                .findings
                .sort_by_key(|f| (f.check, f.target, f.reason.as_str()));
            report.overall = overall(&report.findings);
            return report;
        }
    };
    let parent = match reconstruct_parent(backup) {
        Ok(p) => p,
        Err(code) => {
            let mut report =
                review_canonical(&[], Some(backup), brief_bytes, policy_bytes, validators);
            report.findings.retain(|f| f.check != Check::Structure);
            report.findings.push(Finding::error(Check::Structure, code));
            report
                .findings
                .sort_by_key(|f| (f.check, f.target, f.reason.as_str()));
            report.overall = overall(&report.findings);
            return report;
        }
    };

    // Reuse 100% of the canonical parent verification pipeline (signatures, scope, settlement, PQ).
    let mut report = review_canonical(
        &parent.master_wav,
        Some(backup),
        brief_bytes,
        policy_bytes,
        validators,
    );
    report.context.rendition_digest = Some(rendition.digest());
    report.context.rendition_transform = Some(rendition.transform.kind.as_str().into());

    // 1. Check parent edition, master digest, and editor key binding.
    if rendition.parent_edition_digest.0 != parent.edition_digest
        || rendition.parent_master_digest.0 != parent.master_digest
        || rendition.editor.0 != parent.editor
    {
        report.findings.push(
            Finding::error(Check::Scope, "RENDITION_PARENT_MISMATCH").detail(
                "Rendition does not match the parent edition digest, master digest, or editor key.",
            ),
        );
    }

    // 2. Verify editor's Ed25519 signature over the canonical rendition digest.
    if let Err(code) = rendition.verify_signature() {
        report
            .findings
            .push(Finding::error(Check::Signatures, code));
    }

    // 3. Enforce musician grant permissions for gain/trim transforms.
    if let Err(code) = rendition.check_permissions(&parent.grant_flags) {
        report
            .findings
            .push(Finding::error(Check::Scope, code).detail(format!(
                "One or more musician grants do not permit the '{}' rendition transform.",
                rendition.transform.kind.as_str()
            )));
    }

    // 4. Verify delivered file size, container magic, and cryptographic file digest.
    let actual_digest = delivery_file_digest(delivery);
    let sniffed = sniff_container(delivery);
    let container_ok = sniffed
        .map(|(c, codec)| c == rendition.delivery.container && codec == rendition.delivery.codec)
        .unwrap_or(false);
    let digest_ok = delivery.len() as u64 == rendition.delivery.size_bytes
        && actual_digest == rendition.delivery.digest;

    report.findings.retain(|f| {
        f.check != Check::Audio || !matches!(f.reason.as_str(), "PCM_MISMATCH" | "PCM_MATCH")
    });

    if !digest_ok || !container_ok {
        report.findings.push(
            Finding::error(Check::Audio, "RENDITION_MISMATCH")
                .detail("Delivered file bytes or container do not match the signed rendition.")
                .values(
                    json!({
                        "digest": rendition.delivery.digest,
                        "sizeBytes": rendition.delivery.size_bytes,
                        "container": rendition.delivery.container,
                        "codec": rendition.delivery.codec,
                    }),
                    json!({
                        "digest": actual_digest,
                        "sizeBytes": delivery.len(),
                        "container": sniffed.map(|x| x.0),
                        "codec": sniffed.map(|x| x.1),
                    }),
                ),
        );
    } else if matches!(rendition.delivery.container.as_str(), "wav" | "flac") {
        // Pure-Rust deterministic PCM verification for lossless WAV and FLAC renditions.
        match verify_lossless_transform(&parent.expected_pcm, delivery, &rendition) {
            Ok(summary) => {
                report.findings.push(
                    Finding::new(Check::Audio, None, Status::Pass, "RENDITION_MATCH")
                        .detail(summary)
                        .values(
                            json!({
                                "parentMasterDigest": hex::encode(parent.master_digest),
                                "transform": rendition.transform.kind.as_str(),
                                "gainMillibels": rendition.transform.gain_millibels,
                            }),
                            json!({
                                "deliveryDigest": actual_digest,
                                "container": rendition.delivery.container,
                                "codec": rendition.delivery.codec,
                            }),
                        ),
                );
            }
            Err((code, detail, actual)) => {
                report.findings.push(
                    Finding::error(Check::Audio, code)
                        .detail(detail)
                        .values(rendition.transform.kind.as_str(), actual),
                );
            }
        }
    } else {
        // Lossy containers (MP3/Opus/AAC/OGG): exact signed file digest verified offline.
        report.findings.push(
            Finding::new(Check::Audio, None, Status::Pass, "RENDITION_MATCH")
                .detail(format!(
                    "Signed {}/{} rendition verified ({}, exact file digest matches editor signature; perceptual equivalence not decoded offline).",
                    rendition.delivery.container,
                    rendition.delivery.codec,
                    rendition.transform.kind.as_str()
                ))
                .values(
                    json!({
                        "parentMasterDigest": hex::encode(parent.master_digest),
                        "transform": rendition.transform.kind.as_str(),
                        "gainMillibels": rendition.transform.gain_millibels,
                    }),
                    json!({
                        "deliveryDigest": actual_digest,
                        "container": rendition.delivery.container,
                        "codec": rendition.delivery.codec,
                        "bitrateKbps": rendition.delivery.bitrate_kbps,
                    }),
                ),
        );
    }

    let rendition_ok = report.findings.iter().all(|f| {
        !matches!(f.check, Check::Signatures | Check::Audio | Check::Scope)
            || f.status == Status::Pass
    });
    if !rendition_ok {
        report
            .findings
            .retain(|f| !(f.check == Check::Edition && f.status == Status::Pass));
    }

    report
        .findings
        .sort_by_key(|f| (f.check, f.target, f.reason.as_str()));
    report.overall = overall(&report.findings);
    report
}

fn verify_lossless_transform(
    parent_pcm: &[u8],
    delivery: &[u8],
    rendition: &Rendition,
) -> Result<String, (&'static str, String, Value)> {
    let canonical = ingest::ingest_bytes(delivery, false).map_err(|e| {
        (
            "RENDITION_TRANSFORM_MISMATCH",
            format!("Failed to decode lossless rendition ({e})."),
            json!({ "error": e }),
        )
    })?;
    if canonical.source_rate != rendition.delivery.sample_rate
        || canonical.source_channels != rendition.delivery.channels
    {
        return Err((
            "RENDITION_TRANSFORM_MISMATCH",
            "Lossless rendition format does not match signed metadata.".into(),
            json!({
                "sampleRate": canonical.source_rate,
                "channels": canonical.source_channels,
            }),
        ));
    }
    let delivered_pcm = &canonical.wav[canonical.pcm_offset
        ..canonical.pcm_offset + canonical.frames as usize * usize::from(canonical.channels) * 2];
    if canonical.channels != 2 {
        return Err((
            "RENDITION_TRANSFORM_MISMATCH",
            "Expected stereo PCM for lossless rendition comparison.".into(),
            json!({ "channels": canonical.channels }),
        ));
    }
    let diff = stemproof_audio::diff::analyze(parent_pcm, delivered_pcm);
    let target_gain_db = f64::from(rendition.transform.gain_millibels) / 100.0;

    match rendition.transform.kind {
        TransformKind::LosslessTranscode => {
            if diff.kind != DiffKind::Identical {
                return Err((
                    "RENDITION_TRANSFORM_MISMATCH",
                    "Declared lossless_transcode differs from canonical parent PCM.".into(),
                    diff_json(&diff),
                ));
            }
            Ok(format!(
                "Signed lossless {}/{} rendition verified (PCM bit-identical to canonical parent master).",
                rendition.delivery.container, rendition.delivery.codec
            ))
        }
        TransformKind::Gain => {
            let est = diff.estimated_gain_db.unwrap_or(0.0);
            if diff.frame_delta != 0
                || (diff.correlation < 0.99 && diff.clipped_samples == 0)
                || (est - target_gain_db).abs() > 0.25
            {
                return Err((
                    "RENDITION_TRANSFORM_MISMATCH",
                    format!(
                        "Declared gain {:+.2} dB does not match measured audio diff.",
                        target_gain_db
                    ),
                    diff_json(&diff),
                ));
            }
            Ok(format!(
                "Signed {}/{} gain rendition verified ({:+.2} dB declared, {:+.2} dB measured, r={:.6}).",
                rendition.delivery.container,
                rendition.delivery.codec,
                target_gain_db,
                est,
                diff.correlation
            ))
        }
        TransformKind::Trim => {
            let head = rendition.transform.head_trim_frames as usize;
            let tail = rendition.transform.tail_trim_frames as usize;
            let parent_frames = parent_pcm.len() / 4;
            let Some(end) = parent_frames.checked_sub(tail).filter(|&e| head <= e) else {
                return Err((
                    "RENDITION_TRANSFORM_MISMATCH",
                    "Declared trim exceeds parent master duration.".into(),
                    diff_json(&diff),
                ));
            };
            let expected_slice = &parent_pcm[head * 4..end * 4];
            if expected_slice != delivered_pcm {
                return Err((
                    "RENDITION_TRANSFORM_MISMATCH",
                    "Declared trim does not match measured frame shift and length.".into(),
                    diff_json(&diff),
                ));
            }
            Ok(format!(
                "Signed {}/{} trim rendition verified (head {} / tail {} frames, remaining PCM bit-identical).",
                rendition.delivery.container,
                rendition.delivery.codec,
                rendition.transform.head_trim_frames,
                rendition.transform.tail_trim_frames
            ))
        }
        TransformKind::GainAndTrim => {
            let head = rendition.transform.head_trim_frames as usize;
            let tail = rendition.transform.tail_trim_frames as usize;
            let parent_frames = parent_pcm.len() / 4;
            let Some(end) = parent_frames.checked_sub(tail).filter(|&e| head <= e) else {
                return Err((
                    "RENDITION_TRANSFORM_MISMATCH",
                    "Declared gain_and_trim exceeds parent master duration.".into(),
                    diff_json(&diff),
                ));
            };
            let expected_slice = &parent_pcm[head * 4..end * 4];
            let slice_diff = stemproof_audio::diff::analyze(expected_slice, delivered_pcm);
            let est = slice_diff.estimated_gain_db.unwrap_or(0.0);
            if slice_diff.frame_delta != 0
                || (slice_diff.correlation < 0.99 && slice_diff.clipped_samples == 0)
                || (est - target_gain_db).abs() > 0.25
            {
                return Err((
                    "RENDITION_TRANSFORM_MISMATCH",
                    "Declared gain_and_trim does not match measured audio diff.".into(),
                    diff_json(&slice_diff),
                ));
            }
            Ok(format!(
                "Signed {}/{} gain+trim rendition verified ({:+.2} dB, head {} / tail {} frames).",
                rendition.delivery.container,
                rendition.delivery.codec,
                target_gain_db,
                rendition.transform.head_trim_frames,
                rendition.transform.tail_trim_frames
            ))
        }
        TransformKind::LossyTranscode => Err((
            "RENDITION_TRANSFORM_MISMATCH",
            "Lossy transform declaration is invalid for a lossless container.".into(),
            diff_json(&diff),
        )),
    }
}
