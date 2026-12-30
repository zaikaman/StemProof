use crate::{Options, SMALL, bounded, read};
use serde_json::{Value, json};
use std::{
    fs::File,
    io::{Read, Write},
    path::PathBuf,
    process::{Command, Stdio},
};
use stemproof_audio::{
    diff::DiffKind,
    flac,
    ingest::{canonicalize_f32, ingest_bytes},
    pcm::stereo,
};
use stemproof_package::{
    evidence::Evidence,
    flac_evidence,
    manifest::Manifest as ManifestV1,
    multitrack::{MAX_SIDECAR, Sidecar, peek_master_digest},
    rendition::{
        Rendition, RenditionDelivery, RenditionTransform, SCHEMA as RENDITION_SCHEMA,
        TransformKind, delivery_file_digest, sniff_container,
    },
    riff,
    scalars::Fixed,
};
use stemproof_verification::{
    context::Context,
    findings::{CHECKS, Check, Finding, overall},
    review::Report,
};

const MAX_VAULT_FILES: usize = 1000;
const MAX_FFMPEG_PCM_BYTES: usize = 192_000 * 120 * 8 * 4;

#[derive(Debug)]
struct ProbeInfo {
    sample_rate: u32,
    channels: u16,
    bitrate_kbps: Option<u32>,
    frames: Option<u32>,
    codec: String,
}

fn parse_probe_json(bytes: &[u8]) -> Result<ProbeInfo, &'static str> {
    let val: Value = serde_json::from_slice(bytes).map_err(|_| "UNSUPPORTED_FORMAT")?;
    let s = val["streams"]
        .as_array()
        .and_then(|a| a.first())
        .ok_or("UNSUPPORTED_FORMAT")?;
    let sample_rate: u32 = s["sample_rate"]
        .as_str()
        .and_then(|v| v.parse().ok())
        .ok_or("BAD_FORMAT")?;
    let channels: u16 = s["channels"]
        .as_u64()
        .and_then(|v| u16::try_from(v).ok())
        .ok_or("BAD_FORMAT")?;
    let bitrate_kbps = s["bit_rate"]
        .as_str()
        .and_then(|v| v.parse::<u64>().ok())
        .map(|b| (b / 1000) as u32);
    let frames = s["nb_samples"]
        .as_str()
        .and_then(|v| v.parse::<u32>().ok())
        .or_else(|| {
            s["duration"]
                .as_str()
                .and_then(|v| v.parse::<f64>().ok())
                .map(|d| (d * f64::from(sample_rate)).round() as u32)
        });
    let codec = s["codec_name"].as_str().unwrap_or("pcm").to_string();
    Ok(ProbeInfo {
        sample_rate,
        channels,
        bitrate_kbps,
        frames,
        codec,
    })
}

fn probe_with_ffprobe(path: &str) -> Result<ProbeInfo, &'static str> {
    let args = "-v error -select_streams a:0 -show_entries stream=codec_name,sample_rate,channels,bit_rate,nb_samples,duration -of json";
    let out = Command::new("ffprobe")
        .args(args.split_ascii_whitespace())
        .arg(path)
        .stdin(Stdio::null())
        .output()
        .map_err(|_| "UNSUPPORTED_FORMAT")?;
    if !out.status.success() {
        return Err("UNSUPPORTED_FORMAT");
    }
    parse_probe_json(&out.stdout)
}

fn decode_with_ffmpeg_f32(path: &str, rate: u32, channels: u16) -> Result<Vec<f32>, &'static str> {
    let mut child = Command::new("ffmpeg")
        .args(
            "-nostdin -hide_banner -loglevel error -protocol_whitelist file,pipe"
                .split_ascii_whitespace(),
        )
        .args(["-i", path, "-f", "f32le", "-acodec", "pcm_f32le"])
        .args(["-ac", &channels.to_string(), "-ar", &rate.to_string()])
        .arg("pipe:1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|_| "UNSUPPORTED_FORMAT")?;
    let mut raw = Vec::new();
    child
        .stdout
        .take()
        .ok_or("IO")?
        .take(MAX_FFMPEG_PCM_BYTES as u64 + 1)
        .read_to_end(&mut raw)
        .map_err(|_| "IO")?;
    if !child.wait().map_err(|_| "IO")?.success() {
        return Err("UNSUPPORTED_FORMAT");
    }
    if raw.len() > MAX_FFMPEG_PCM_BYTES || !raw.len().is_multiple_of(4) {
        return Err("LIMIT");
    }
    Ok(raw
        .chunks_exact(4)
        .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
        .collect())
}

pub fn ingest(path: &str, opts: &Options) -> Result<Value, &'static str> {
    let out_path = opts.get("--out").ok_or("USAGE")?;
    let force_mono = opts.contains_key("--mono");
    let raw = read(path, 128 << 20)?;
    let canon = match ingest_bytes(&raw, force_mono) {
        Ok(c) => c,
        Err("UNSUPPORTED_FORMAT") => {
            let probe = probe_with_ffprobe(path)?;
            let label: &'static str = match probe.codec.as_str() {
                "mp3" => "mp3",
                "opus" => "opus",
                "vorbis" => "ogg",
                "aac" => "aac",
                _ => "ffmpeg",
            };
            let samples = decode_with_ffmpeg_f32(path, probe.sample_rate, probe.channels)?;
            canonicalize_f32(
                &samples,
                probe.sample_rate,
                probe.channels,
                force_mono,
                label,
            )?
        }
        Err(e) => return Err(e),
    };
    File::create_new(out_path)
        .and_then(|mut f| f.write_all(&canon.wav))
        .map_err(|_| "IO")?;
    Ok(json!({
        "sourceFormat": canon.source_format,
        "sourceRate": canon.source_rate,
        "sourceChannels": canon.source_channels,
        "sourceBits": canon.source_bits,
        "channels": canon.channels,
        "frames": canon.frames,
        "converted": canon.converted,
        "digest": hex::encode(canon.digest),
        "outputBytes": canon.wav.len(),
        "hasEvidence": canon.evidence.is_some(),
    }))
}

pub fn embed(path: &str, opts: &Options) -> Result<Value, &'static str> {
    let backup_path = opts.get("--backup").ok_or("USAGE")?;
    let out_path = opts.get("--out").ok_or("USAGE")?;
    let audio = read(path, stemproof_package::limits::WAV as u64)?;
    let backup = read(backup_path, MAX_SIDECAR as u64)?;
    let expected = peek_master_digest(&backup)?;
    let (container, out_bytes) = if audio.starts_with(b"fLaC") {
        let (pcm, _) = flac::decode_canonical_stereo(&audio)?;
        if stereo(&pcm)?.digest() != expected.0 {
            return Err("MASTER_MISMATCH");
        }
        ("flac", flac_evidence::write(&audio, &backup)?)
    } else {
        let (pcm, _) = riff::read(&audio)?;
        if stereo(pcm)?.digest() != expected.0 {
            return Err("MASTER_MISMATCH");
        }
        ("wav", riff::write(pcm, Some(&backup))?)
    };
    File::create_new(out_path)
        .and_then(|mut f| f.write_all(&out_bytes))
        .map_err(|_| "IO")?;
    Ok(json!({
        "embedded": true,
        "container": container,
        "masterDigest": hex::encode(expected.0),
        "evidenceBytes": backup.len(),
        "outputBytes": out_bytes.len(),
    }))
}

pub enum VaultLookup {
    None,
    Unique(PathBuf, Vec<u8>),
    Ambiguous(Vec<String>),
}

pub fn resolve_evidence_dir(audio: &[u8], dir: &str) -> Result<VaultLookup, &'static str> {
    // Never fall back to a directory lookup if embedded evidence is already present.
    let target = match stemproof_verification::rendition::read_container(audio) {
        Ok(container) => {
            if container.embedded.is_some() {
                return Ok(VaultLookup::None);
            }
            match stereo(&container.pcm) {
                Ok(p) => p.digest(),
                Err(_) => return Ok(VaultLookup::None),
            }
        }
        Err(_) => return Ok(VaultLookup::None),
    };
    let entries = std::fs::read_dir(dir).map_err(|_| "IO")?;
    let mut matches: Vec<PathBuf> = Vec::new();
    for (seen, item) in entries.enumerate() {
        if seen >= MAX_VAULT_FILES {
            return Err("LIMIT");
        }
        let entry = item.map_err(|_| "IO")?;
        let path = entry.path();
        let meta = std::fs::symlink_metadata(&path).map_err(|_| "IO")?;
        if !meta.is_file() || meta.file_type().is_symlink() {
            continue;
        }
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("");
        if !ext.eq_ignore_ascii_case("stpf") {
            continue;
        }
        let mut prefix = Vec::new();
        File::open(&path)
            .map_err(|_| "IO")?
            .take((SMALL + 32).min(meta.len()))
            .read_to_end(&mut prefix)
            .map_err(|_| "IO")?;
        if let Ok(digest) = peek_master_digest(&prefix)
            && digest.0 == target
        {
            matches.push(path);
        }
    }
    matches.sort();
    // Deduplicate byte-identical copies of the exact same `.stpf` backup while still
    // refusing to guess between distinct purchases/campaigns sharing identical PCM.
    let mut unique: Vec<(PathBuf, Vec<u8>)> = Vec::new();
    for p in matches {
        let bytes = bounded(p.to_str().ok_or("IO")?, MAX_SIDECAR as u64)?;
        if !unique.iter().any(|(_, existing)| existing == &bytes) {
            unique.push((p, bytes));
        }
    }
    match unique.len() {
        0 => Ok(VaultLookup::None),
        1 => {
            let (p, bytes) = unique.pop().unwrap();
            Ok(VaultLookup::Unique(p, bytes))
        }
        _ => Ok(VaultLookup::Ambiguous(
            unique
                .into_iter()
                .filter_map(|(p, _)| p.file_name().map(|n| n.to_string_lossy().into_owned()))
                .collect(),
        )),
    }
}

pub fn ambiguous_report(wav: &[u8], candidates: &[String]) -> Report {
    let mut context = Context::default();
    if let Ok(container) = stemproof_verification::rendition::read_container(wav)
        && let Ok(p) = stereo(&container.pcm)
    {
        context.master_digest = Some(hex::encode(p.digest()));
    }
    let mut findings = vec![
        Finding::error(Check::Structure, "MULTIPLE_BACKUPS_MATCH")
            .detail("Multiple .stpf backups match this stripped audio digest. Pass --backup explicitly to choose the campaign.")
            .values("1 matching backup", json!(candidates)),
    ];
    for check in CHECKS {
        if check != Check::Structure {
            findings.push(Finding::error(check, "UNAVAILABLE"));
        }
    }
    findings.sort_by_key(|f| (f.check, f.target, f.reason.as_str()));
    Report {
        schema: "stemproof/review/1",
        overall: overall(&findings),
        context,
        findings,
        manifest: None,
    }
}

struct ParentBackup {
    pcm: Vec<u8>,
    edition_digest: [u8; 32],
    master_digest: [u8; 32],
    editor: [u8; 32],
    grant_flags: Vec<u16>,
}

fn parent_from_backup(backup: &[u8]) -> Result<ParentBackup, &'static str> {
    if backup.starts_with(b"STPF\x02") {
        let side = Sidecar::decode(backup)?;
        let recipe = side.manifest.recipe()?;
        let (pcm, _) = recipe.render(&side.sources)?;
        return Ok(ParentBackup {
            pcm,
            edition_digest: side.manifest.edition_digest()?.0,
            master_digest: side.manifest.edition.master_digest.0,
            editor: side.manifest.edition.editor.0,
            grant_flags: side
                .manifest
                .private_terms
                .iter()
                .map(|t| t.flags)
                .collect(),
        });
    }
    if backup.starts_with(b"STPF\x01\0") {
        let ev = Evidence::parse_with_trailer(backup)?.0;
        let m = ManifestV1::decode(ev.manifest)?;
        let recipe = stemproof_audio::recipe::Recipe::parse(&m.edition.recipe.0)?;
        let sources = [
            stemproof_audio::pcm::mono(ev.sources[0], 48_000, 1)?,
            stemproof_audio::pcm::mono(ev.sources[1], 48_000, 1)?,
            stemproof_audio::pcm::mono(ev.sources[2], 48_000, 1)?,
        ];
        let pcm = stemproof_audio::render::render(sources, &recipe)?;
        return Ok(ParentBackup {
            pcm,
            edition_digest: m.edition.digest(&m.purchase).0,
            master_digest: m.edition.master_digest.0,
            editor: m.edition.editor.0,
            grant_flags: m.private_terms.iter().map(|t| t.flags).collect(),
        });
    }
    Err("BAD_STPF")
}

pub fn rendition(action: &str, opts: &Options) -> Result<Value, &'static str> {
    if action != "create" {
        return Err("USAGE");
    }
    let backup_path = opts.get("--backup").ok_or("USAGE")?;
    let file_path = opts.get("--file").ok_or("USAGE")?;
    let out_path = opts.get("--out").ok_or("USAGE")?;
    let unsigned = opts.contains_key("--unsigned");

    let backup = read(backup_path, MAX_SIDECAR as u64)?;
    let delivery = read(file_path, stemproof_package::limits::WAV as u64)?;
    let parent = parent_from_backup(&backup)?;
    if let Some(master_path) = opts.get("--master") {
        let master = read(master_path, stemproof_package::limits::WAV as u64)?;
        let c = stemproof_verification::rendition::read_container(&master)?;
        if stereo(&c.pcm)?.digest() != parent.master_digest {
            return Err("MASTER_MISMATCH");
        }
    }

    let (container, codec) = sniff_container(&delivery).ok_or("UNSUPPORTED_FORMAT")?;
    let is_lossless = matches!(container, "wav" | "flac");
    let (sample_rate, channels, frames, bitrate_kbps, transform) = if is_lossless {
        let canon = ingest_bytes(&delivery, false)?;
        if canon.channels != 2 {
            return Err("CHANNELS");
        }
        let delivered_pcm =
            &canon.wav[canon.pcm_offset..canon.pcm_offset + canon.frames as usize * 4];
        let diff = stemproof_audio::diff::analyze(&parent.pcm, delivered_pcm);
        let t = match opts
            .get("--transform")
            .map(String::as_str)
            .unwrap_or("auto")
        {
            "auto" => match diff.kind {
                DiffKind::Identical => RenditionTransform {
                    kind: TransformKind::LosslessTranscode,
                    gain_millibels: 0,
                    head_trim_frames: 0,
                    tail_trim_frames: 0,
                },
                DiffKind::UniformGain => RenditionTransform {
                    kind: TransformKind::Gain,
                    gain_millibels: (diff.estimated_gain_db.unwrap_or(0.0) * 100.0).round() as i32,
                    head_trim_frames: 0,
                    tail_trim_frames: 0,
                },
                DiffKind::ExactTrimOrShift => {
                    let head = diff.best_lag_frames.max(0) as u32;
                    let total_loss = (-diff.frame_delta).max(0) as u32;
                    let tail = total_loss.saturating_sub(head);
                    RenditionTransform {
                        kind: TransformKind::Trim,
                        gain_millibels: 0,
                        head_trim_frames: head,
                        tail_trim_frames: tail,
                    }
                }
                _ => return Err("RENDITION_TRANSFORM_MISMATCH"),
            },
            "lossless" => RenditionTransform {
                kind: TransformKind::LosslessTranscode,
                gain_millibels: 0,
                head_trim_frames: 0,
                tail_trim_frames: 0,
            },
            "gain" => {
                let mb = opts
                    .get("--gain-mb")
                    .and_then(|s| s.parse::<i32>().ok())
                    .unwrap_or_else(|| {
                        (diff.estimated_gain_db.unwrap_or(0.0) * 100.0).round() as i32
                    });
                RenditionTransform {
                    kind: TransformKind::Gain,
                    gain_millibels: mb,
                    head_trim_frames: 0,
                    tail_trim_frames: 0,
                }
            }
            "trim" => {
                let head = diff.best_lag_frames.max(0) as u32;
                let total_loss = (-diff.frame_delta).max(0) as u32;
                RenditionTransform {
                    kind: TransformKind::Trim,
                    gain_millibels: 0,
                    head_trim_frames: head,
                    tail_trim_frames: total_loss.saturating_sub(head),
                }
            }
            _ => return Err("USAGE"),
        };
        (
            canon.source_rate,
            canon.source_channels,
            canon.frames,
            None,
            t,
        )
    } else {
        let probed = probe_with_ffprobe(file_path).ok();
        let rate = opts
            .get("--sample-rate")
            .and_then(|s| s.parse().ok())
            .or_else(|| probed.as_ref().map(|p| p.sample_rate))
            .unwrap_or(48_000);
        let ch = opts
            .get("--channels")
            .and_then(|s| s.parse().ok())
            .or_else(|| probed.as_ref().map(|p| p.channels as u8))
            .unwrap_or(2);
        let bitrate = opts
            .get("--bitrate-kbps")
            .and_then(|s| s.parse().ok())
            .or_else(|| probed.as_ref().and_then(|p| p.bitrate_kbps));
        let frames = opts
            .get("--frames")
            .and_then(|s| s.parse().ok())
            .or_else(|| probed.as_ref().and_then(|p| p.frames))
            .unwrap_or((parent.pcm.len() / 4) as u32);
        let gain_mb: i32 = opts
            .get("--gain-mb")
            .and_then(|s| s.parse().ok())
            .unwrap_or(0);
        let kind = if gain_mb != 0 {
            TransformKind::Gain
        } else {
            TransformKind::LossyTranscode
        };
        (
            rate,
            ch,
            frames,
            bitrate,
            RenditionTransform {
                kind,
                gain_millibels: gain_mb,
                head_trim_frames: 0,
                tail_trim_frames: 0,
            },
        )
    };

    let mut rend = Rendition {
        schema: RENDITION_SCHEMA.into(),
        parent_edition_digest: Fixed(parent.edition_digest),
        parent_master_digest: Fixed(parent.master_digest),
        editor: Fixed(parent.editor),
        delivery: RenditionDelivery {
            digest: delivery_file_digest(&delivery),
            size_bytes: delivery.len() as u64,
            container: container.into(),
            codec: codec.into(),
            sample_rate,
            channels,
            frames,
            bitrate_kbps,
        },
        transform,
        signature: Fixed([0u8; 64]),
    };
    rend.validate_shape()?;
    rend.check_permissions(&parent.grant_flags)?;

    if let Some(key_path) = opts.get("--signing-key-file") {
        let hex_seed = String::from_utf8(read(key_path, 256)?).map_err(|_| "BAD_KEY")?;
        let raw_seed = hex::decode(hex_seed.trim()).map_err(|_| "BAD_KEY")?;
        let seed: [u8; 32] = raw_seed.try_into().map_err(|_| "BAD_KEY")?;
        rend.sign_with_seed(&seed)?;
        rend.verify_signature()?;
    } else if let Some(sig_hex) = opts.get("--signature") {
        let raw_sig = hex::decode(sig_hex.trim()).map_err(|_| "BAD_RENDITION_SIGNATURE")?;
        let sig: [u8; 64] = raw_sig.try_into().map_err(|_| "BAD_RENDITION_SIGNATURE")?;
        rend.signature = Fixed(sig);
        rend.verify_signature()?;
    } else if !unsigned {
        return Err("USAGE");
    }

    let json_bytes = serde_json::to_vec_pretty(&rend).map_err(|_| "IO")?;
    File::create_new(out_path)
        .and_then(|mut f| f.write_all(&json_bytes))
        .map_err(|_| "IO")?;
    Ok(json!({
        "schema": rend.schema,
        "renditionDigest": hex::encode(rend.digest().0),
        "deliveryDigest": hex::encode(rend.delivery.digest.0),
        "container": rend.delivery.container,
        "codec": rend.delivery.codec,
        "transform": rend.transform.kind.as_str(),
        "signed": !unsigned,
    }))
}

#[cfg(test)]
mod tests {
    use super::parse_probe_json;

    #[test]
    fn parse_probe_json_reads_nb_samples_duration_and_rejects_bad_payloads() {
        let with_samples = br#"{"streams":[{"codec_name":"mp3","sample_rate":"48000","channels":2,"bit_rate":"320000","nb_samples":"48000"}]}"#;
        let info = parse_probe_json(with_samples).unwrap();
        assert_eq!(info.codec, "mp3");
        assert_eq!(info.sample_rate, 48_000);
        assert_eq!(info.channels, 2);
        assert_eq!(info.bitrate_kbps, Some(320));
        assert_eq!(info.frames, Some(48_000));

        let with_duration = br#"{"streams":[{"codec_name":"opus","sample_rate":"48000","channels":2,"duration":"1.5"}]}"#;
        let info_d = parse_probe_json(with_duration).unwrap();
        assert_eq!(info_d.codec, "opus");
        assert_eq!(info_d.bitrate_kbps, None);
        assert_eq!(info_d.frames, Some(72_000));

        assert_eq!(parse_probe_json(b"{}").unwrap_err(), "UNSUPPORTED_FORMAT");
        assert_eq!(
            parse_probe_json(br#"{"streams":[{"channels":2}]}"#).unwrap_err(),
            "BAD_FORMAT"
        );
        assert_eq!(
            parse_probe_json(br#"{"streams":[{"sample_rate":"48000"}]}"#).unwrap_err(),
            "BAD_FORMAT"
        );
    }
}
