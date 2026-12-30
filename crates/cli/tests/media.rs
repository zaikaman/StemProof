use serde_json::Value;
use std::{
    fs,
    path::PathBuf,
    process::{Command, Output},
};
use stemproof_package::riff;

fn cli(args: &[&str], exit: i32) -> Output {
    let out = Command::new(env!("CARGO_BIN_EXE_stemproof"))
        .current_dir("../../fixtures")
        .args(args)
        .output()
        .unwrap();
    assert_eq!(
        out.status.code(),
        Some(exit),
        "{args:?}: stdout={} stderr={}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    out
}

fn json_output(out: &Output) -> Value {
    assert!(out.stderr.is_empty());
    serde_json::from_slice(&out.stdout).unwrap()
}

fn temp_dir(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("stemproof-media-{}-{label}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn ingest_embed_vault_and_rendition_commands_work_end_to_end() {
    let dir = temp_dir("e2e");

    // 1. Ingest 44.1 kHz 24-bit WAV (stereo + mono) and committed FLAC/AIFF fixtures.
    let mut pcm24 = Vec::new();
    for i in 0..4410usize {
        let s = (((i * 997) % 10000) as i32 - 5000) << 8;
        pcm24.extend_from_slice(&s.to_le_bytes()[..3]);
        pcm24.extend_from_slice(&(-s).to_le_bytes()[..3]);
    }
    let mut raw_wav = Vec::new();
    raw_wav.extend_from_slice(b"RIFF");
    raw_wav.extend_from_slice(&(36u32 + pcm24.len() as u32).to_le_bytes());
    raw_wav.extend_from_slice(b"WAVEfmt ");
    raw_wav.extend_from_slice(&16u32.to_le_bytes());
    raw_wav.extend_from_slice(&1u16.to_le_bytes());
    raw_wav.extend_from_slice(&2u16.to_le_bytes());
    raw_wav.extend_from_slice(&44_100u32.to_le_bytes());
    raw_wav.extend_from_slice(&(44_100u32 * 6).to_le_bytes());
    raw_wav.extend_from_slice(&6u16.to_le_bytes());
    raw_wav.extend_from_slice(&24u16.to_le_bytes());
    raw_wav.extend_from_slice(b"data");
    raw_wav.extend_from_slice(&(pcm24.len() as u32).to_le_bytes());
    raw_wav.extend_from_slice(&pcm24);

    let in_path = dir.join("raw-24bit.wav");
    let stereo_out = dir.join("canon-stereo.wav");
    let mono_out = dir.join("canon-mono.wav");
    let flac_out = dir.join("canon-flac.wav");
    fs::write(&in_path, &raw_wav).unwrap();

    let stereo_report = json_output(&cli(
        &[
            "ingest",
            in_path.to_str().unwrap(),
            "--out",
            stereo_out.to_str().unwrap(),
        ],
        0,
    ));
    assert_eq!(stereo_report["channels"], 2);
    assert_eq!(stereo_report["frames"], 4800);
    assert_eq!(stereo_report["converted"], true);

    let mono_report = json_output(&cli(
        &[
            "ingest",
            in_path.to_str().unwrap(),
            "--mono",
            "--out",
            mono_out.to_str().unwrap(),
        ],
        0,
    ));
    assert_eq!(mono_report["channels"], 1);
    assert_eq!(mono_report["frames"], 4800);

    let flac_report = json_output(&cli(
        &[
            "ingest",
            "../tests/setup/audio/tone.flac",
            "--out",
            flac_out.to_str().unwrap(),
        ],
        0,
    ));
    assert_eq!(flac_report["sourceFormat"], "flac");

    // 2. Embed backup into stripped WAV and verify directly without --backup.
    let reembedded = dir.join("reembedded.wav");
    let embed_report = json_output(&cli(
        &[
            "embed",
            "masters/stripped.wav",
            "--backup",
            "masters/a.stpf",
            "--out",
            reembedded.to_str().unwrap(),
        ],
        0,
    ));
    assert_eq!(embed_report["embedded"], true);
    assert_eq!(
        json_output(&cli(
            &[
                "verify",
                reembedded.to_str().unwrap(),
                "--brief",
                "briefs/a.json",
                "--policy",
                "trust/policy.json",
                "--validators",
                "trust/validators.toml",
                "--json",
            ],
            0,
        ))["overall"],
        "pass"
    );
    let bad_embed = dir.join("bad-embed.wav");
    assert_eq!(
        json_output(&cli(
            &[
                "embed",
                stereo_out.to_str().unwrap(),
                "--backup",
                "masters/a.stpf",
                "--out",
                bad_embed.to_str().unwrap(),
            ],
            1,
        ))["error"],
        "MASTER_MISMATCH"
    );

    // 3. Content-addressed --evidence-dir: dedup identical copies, refuse dual-campaign ambiguity.
    let vault = dir.join("vault");
    fs::create_dir(&vault).unwrap();
    fs::copy(
        "../../fixtures/masters/a.stpf",
        vault.join("unrelated-name.stpf"),
    )
    .unwrap();
    fs::copy(
        "../../fixtures/masters/a.stpf",
        vault.join("unrelated-copy.stpf"),
    )
    .unwrap();
    let unique = json_output(&cli(
        &[
            "verify",
            "masters/stripped.wav",
            "--evidence-dir",
            vault.to_str().unwrap(),
            "--brief",
            "briefs/a.json",
            "--policy",
            "trust/policy.json",
            "--validators",
            "trust/validators.toml",
            "--json",
        ],
        0,
    ));
    assert_eq!(unique["overall"], "pass");
    assert_eq!(unique["context"]["backupUsed"], true);

    let b_wav = fs::read("../../fixtures/masters/b.wav").unwrap();
    let b_stpf = riff::read(&b_wav).unwrap().1.unwrap();
    fs::write(vault.join("winter-copy.stpf"), b_stpf).unwrap();
    let ambiguous = json_output(&cli(
        &[
            "verify",
            "masters/stripped.wav",
            "--evidence-dir",
            vault.to_str().unwrap(),
            "--brief",
            "briefs/a.json",
            "--policy",
            "trust/policy.json",
            "--validators",
            "trust/validators.toml",
            "--json",
        ],
        2,
    ));
    assert_eq!(ambiguous["overall"], "unknown");
    assert!(
        ambiguous["findings"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["reason"] == "MULTIPLE_BACKUPS_MATCH")
    );

    // 4. Unsigned rendition creation (lossless WAV + lossy MP3) + signature verification failures.
    let r_wav = dir.join("master.rendition.json");
    let cr_wav = json_output(&cli(
        &[
            "rendition",
            "create",
            "--backup",
            "orbit/masters/a.stpf",
            "--master",
            "orbit/masters/a.wav",
            "--file",
            "orbit/masters/stripped.wav",
            "--transform",
            "lossless",
            "--unsigned",
            "--out",
            r_wav.to_str().unwrap(),
        ],
        0,
    ));
    assert_eq!(cr_wav["transform"], "lossless_transcode");
    assert_eq!(cr_wav["signed"], false);

    let vr = json_output(&cli(
        &[
            "verify",
            "orbit/masters/stripped.wav",
            "--backup",
            "orbit/masters/a.stpf",
            "--rendition",
            r_wav.to_str().unwrap(),
            "--brief",
            "orbit/briefs/a.json",
            "--policy",
            "orbit/trust/policy.json",
            "--validators",
            "trust/validators.toml",
            "--json",
        ],
        1,
    ));
    assert!(
        vr["findings"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["reason"] == "BAD_RENDITION_SIGNATURE")
    );

    let mp3_p = dir.join("delivery.mp3");
    fs::write(
        &mp3_p,
        [
            b"ID3\x04\0\0\0\0\0\0".as_slice(),
            &[0xFF, 0xFB, 0x90, 0x00, 1, 2],
        ]
        .concat(),
    )
    .unwrap();
    let r_mp3 = dir.join("mp3.rendition.json");
    let cr_mp3 = json_output(&cli(
        &[
            "rendition",
            "create",
            "--backup",
            "orbit/masters/a.stpf",
            "--file",
            mp3_p.to_str().unwrap(),
            "--sample-rate",
            "48000",
            "--channels",
            "2",
            "--frames",
            "720000",
            "--bitrate-kbps",
            "320",
            "--unsigned",
            "--out",
            r_mp3.to_str().unwrap(),
        ],
        0,
    ));
    assert_eq!(cr_mp3["transform"], "lossy_transcode");
    assert_eq!(cr_mp3["signed"], false);

    // Invalid key file / signature fail closed.
    let bad_key = dir.join("bad.seed");
    fs::write(&bad_key, "00".repeat(32)).unwrap();
    let r_bad = dir.join("bad.rendition.json");
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                "orbit/masters/stripped.wav",
                "--signing-key-file",
                bad_key.to_str().unwrap(),
                "--out",
                r_bad.to_str().unwrap(),
            ],
            1,
        ))["error"],
        "WRONG_EDITOR"
    );
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                "orbit/masters/stripped.wav",
                "--signature",
                &"00".repeat(64),
                "--out",
                r_bad.to_str().unwrap(),
            ],
            1,
        ))["error"],
        "BAD_RENDITION_SIGNATURE"
    );

    // 5. Additional CLI branches: auto transform, gain/trim transforms, v1 parent, usage/IO errors, human-readable output.
    let aiff_out = dir.join("canon-aiff.wav");
    assert_eq!(
        json_output(&cli(
            &[
                "ingest",
                "../tests/setup/audio/tone.aiff",
                "--out",
                aiff_out.to_str().unwrap(),
            ],
            0,
        ))["sourceFormat"],
        "aiff"
    );
    cli(&["ingest", in_path.to_str().unwrap()], 3);
    cli(
        &[
            "embed",
            "masters/stripped.wav",
            "--out",
            dir.join("no-bk.wav").to_str().unwrap(),
        ],
        3,
    );
    cli(
        &[
            "rendition",
            "bogus",
            "--backup",
            "orbit/masters/a.stpf",
            "--file",
            "orbit/masters/stripped.wav",
            "--unsigned",
            "--out",
            r_bad.to_str().unwrap(),
        ],
        3,
    );
    cli(
        &[
            "rendition",
            "create",
            "--backup",
            "orbit/masters/a.stpf",
            "--file",
            "orbit/masters/stripped.wav",
            "--transform",
            "bogus",
            "--unsigned",
            "--out",
            r_bad.to_str().unwrap(),
        ],
        3,
    );
    cli(
        &[
            "rendition",
            "create",
            "--backup",
            "orbit/masters/a.stpf",
            "--file",
            "orbit/masters/stripped.wav",
            "--out",
            r_bad.to_str().unwrap(),
        ],
        3,
    );
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--master",
                stereo_out.to_str().unwrap(),
                "--file",
                "orbit/masters/stripped.wav",
                "--unsigned",
                "--out",
                r_bad.to_str().unwrap(),
            ],
            1,
        ))["error"],
        "MASTER_MISMATCH"
    );

    // Auto-detect identical, gain, and trim transforms.
    let r_auto = dir.join("auto.rendition.json");
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                "orbit/masters/stripped.wav",
                "--unsigned",
                "--out",
                r_auto.to_str().unwrap(),
            ],
            0,
        ))["transform"],
        "lossless_transcode"
    );
    let a_wav = fs::read("../../fixtures/orbit/masters/stripped.wav").unwrap();
    let (a_pcm, _) = riff::read(&a_wav).unwrap();
    let gain_fac = 10f64.powf(0.5 / 20.0);
    let mut gained_pcm = Vec::with_capacity(a_pcm.len());
    for c in a_pcm.chunks_exact(2) {
        let s = f64::from(i16::from_le_bytes([c[0], c[1]]));
        gained_pcm.extend_from_slice(
            &((s * gain_fac).round().clamp(-32768.0, 32767.0) as i16).to_le_bytes(),
        );
    }
    let gain_wav = dir.join("gain.wav");
    fs::write(&gain_wav, riff::write(&gained_pcm, None).unwrap()).unwrap();
    let r_gain = dir.join("gain.rendition.json");
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                gain_wav.to_str().unwrap(),
                "--unsigned",
                "--out",
                r_gain.to_str().unwrap(),
            ],
            0,
        ))["transform"],
        "gain"
    );
    let r_gain_explicit = dir.join("gain-exp.rendition.json");
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                gain_wav.to_str().unwrap(),
                "--transform",
                "gain",
                "--gain-mb",
                "50",
                "--unsigned",
                "--out",
                r_gain_explicit.to_str().unwrap(),
            ],
            0,
        ))["transform"],
        "gain"
    );
    let trim_wav = dir.join("trim.wav");
    fs::write(&trim_wav, riff::write(&a_pcm[480 * 4..], None).unwrap()).unwrap();
    let r_trim = dir.join("trim.rendition.json");
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                trim_wav.to_str().unwrap(),
                "--unsigned",
                "--out",
                r_trim.to_str().unwrap(),
            ],
            0,
        ))["transform"],
        "trim"
    );
    let r_trim_exp = dir.join("trim-exp.rendition.json");
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                trim_wav.to_str().unwrap(),
                "--transform",
                "trim",
                "--unsigned",
                "--out",
                r_trim_exp.to_str().unwrap(),
            ],
            0,
        ))["transform"],
        "trim"
    );

    // Human-readable output + empty evidence dir + --rendition without --backup.
    let empty_vault = dir.join("empty-vault");
    fs::create_dir(&empty_vault).unwrap();
    assert_eq!(
        json_output(&cli(
            &[
                "verify",
                "masters/stripped.wav",
                "--evidence-dir",
                empty_vault.to_str().unwrap(),
                "--brief",
                "briefs/a.json",
                "--policy",
                "trust/policy.json",
                "--validators",
                "trust/validators.toml",
                "--json",
            ],
            2,
        ))["overall"],
        "unknown"
    );
    let text_ok = cli(
        &[
            "verify",
            "masters/stripped.wav",
            "--evidence-dir",
            empty_vault.to_str().unwrap(),
            "--brief",
            "briefs/a.json",
            "--policy",
            "trust/policy.json",
            "--validators",
            "trust/validators.toml",
        ],
        2,
    );
    assert!(String::from_utf8_lossy(&text_ok.stdout).contains("Review: UNKNOWN"));
    cli(
        &[
            "verify",
            "orbit/masters/stripped.wav",
            "--rendition",
            r_auto.to_str().unwrap(),
        ],
        3,
    );

    // v1 STPF\x01\0 parent in rendition create.
    let v1_stpf = dir.join("v1.stpf");
    let v1_raw = fs::read("../../fixtures/masters/a.wav").unwrap();
    fs::write(&v1_stpf, riff::read(&v1_raw).unwrap().1.unwrap()).unwrap();
    let r_v1 = dir.join("v1.rendition.json");
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                v1_stpf.to_str().unwrap(),
                "--file",
                "masters/a.wav",
                "--unsigned",
                "--out",
                r_v1.to_str().unwrap(),
            ],
            0,
        ))["transform"],
        "lossless_transcode"
    );

    // 6. Non-ffmpeg remaining branches: bad FLAC embed, vault skips non-.stpf/embedded/corrupt,
    //    auto rendition mismatch, gain auto-detect, lossy gain flag, invalid hex seed, bad backup.
    assert_eq!(
        json_output(&cli(
            &[
                "embed",
                "../tests/setup/audio/tone.flac",
                "--backup",
                "masters/a.stpf",
                "--out",
                dir.join("bad-flac-embed.flac").to_str().unwrap(),
            ],
            1,
        ))["error"],
        "BAD_FORMAT"
    );
    let mut flac_48 = Vec::new();
    flac_48.extend_from_slice(b"fLaC");
    flac_48.push(0x80);
    flac_48.extend_from_slice(&[0, 0, 34]);
    let mut si = [0u8; 34];
    si[0..2].copy_from_slice(&16u16.to_be_bytes());
    si[2..4].copy_from_slice(&16u16.to_be_bytes());
    si[10] = (48_000u32 >> 12) as u8;
    si[11] = (48_000u32 >> 4) as u8;
    si[12] = ((48_000u32 as u8) << 4) | (1 << 1);
    si[13] = 15 << 4;
    si[14..18].copy_from_slice(&16u32.to_be_bytes());
    flac_48.extend_from_slice(&si);
    let mut frame = vec![0xFF, 0xF8, 0x6A, 0x18, 0x00, 0x0F];
    let mut c8 = 0u8;
    for &b in &frame {
        c8 ^= b;
        for _ in 0..8 {
            c8 = if c8 & 0x80 != 0 {
                (c8 << 1) ^ 0x07
            } else {
                c8 << 1
            };
        }
    }
    frame.push(c8);
    frame.extend_from_slice(&[0x00; 6]);
    let mut c16 = 0u16;
    for &b in &frame {
        c16 ^= u16::from(b) << 8;
        for _ in 0..8 {
            c16 = if c16 & 0x8000 != 0 {
                (c16 << 1) ^ 0x8005
            } else {
                c16 << 1
            };
        }
    }
    frame.extend_from_slice(&c16.to_be_bytes());
    flac_48.extend_from_slice(&frame);
    let flac_48_path = dir.join("canon48.flac");
    fs::write(&flac_48_path, &flac_48).unwrap();
    assert_eq!(
        json_output(&cli(
            &[
                "embed",
                flac_48_path.to_str().unwrap(),
                "--backup",
                "masters/a.stpf",
                "--out",
                dir.join("flac-mm.flac").to_str().unwrap(),
            ],
            1,
        ))["error"],
        "MASTER_MISMATCH"
    );

    // Vault skips non-.stpf, ignores vault when embedded evidence exists, handles corrupt input.
    fs::write(empty_vault.join("ignore.txt"), b"hello").unwrap();
    assert_eq!(
        json_output(&cli(
            &[
                "verify",
                "masters/a.wav",
                "--evidence-dir",
                empty_vault.to_str().unwrap(),
                "--brief",
                "briefs/a.json",
                "--policy",
                "trust/policy.json",
                "--validators",
                "trust/validators.toml",
                "--json",
            ],
            0,
        ))["overall"],
        "pass"
    );
    let bad_wav_path = dir.join("not-audio.wav");
    fs::write(&bad_wav_path, b"NOPE").unwrap();
    assert_eq!(
        json_output(&cli(
            &[
                "verify",
                bad_wav_path.to_str().unwrap(),
                "--evidence-dir",
                empty_vault.to_str().unwrap(),
                "--json",
            ],
            1,
        ))["overall"],
        "fail"
    );
    // Auto rendition mismatch on flipped sample & auto gain without --gain-mb & lossy --gain-mb.
    let mut flipped_pcm = a_pcm.to_vec();
    flipped_pcm[0] ^= 1;
    let flip_wav = dir.join("flip.wav");
    fs::write(&flip_wav, riff::write(&flipped_pcm, None).unwrap()).unwrap();
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                flip_wav.to_str().unwrap(),
                "--unsigned",
                "--out",
                r_bad.to_str().unwrap(),
            ],
            1,
        ))["error"],
        "RENDITION_TRANSFORM_MISMATCH"
    );
    let r_gain_auto = dir.join("gain-auto.rendition.json");
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                gain_wav.to_str().unwrap(),
                "--transform",
                "gain",
                "--unsigned",
                "--out",
                r_gain_auto.to_str().unwrap(),
            ],
            0,
        ))["transform"],
        "gain"
    );
    let r_mp3_gain = dir.join("mp3-gain.rendition.json");
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                mp3_p.to_str().unwrap(),
                "--sample-rate",
                "48000",
                "--channels",
                "2",
                "--frames",
                "720000",
                "--gain-mb",
                "50",
                "--unsigned",
                "--out",
                r_mp3_gain.to_str().unwrap(),
            ],
            0,
        ))["transform"],
        "gain"
    );
    // Invalid hex key & invalid backup magic.
    let bad_hex = dir.join("bad-hex.seed");
    fs::write(&bad_hex, "zzzz").unwrap();
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                "orbit/masters/a.stpf",
                "--file",
                "orbit/masters/stripped.wav",
                "--signing-key-file",
                bad_hex.to_str().unwrap(),
                "--out",
                r_bad.to_str().unwrap(),
            ],
            1,
        ))["error"],
        "BAD_KEY"
    );
    let bad_bk = dir.join("bad.stpf");
    fs::write(&bad_bk, b"NOPE").unwrap();
    assert_eq!(
        json_output(&cli(
            &[
                "rendition",
                "create",
                "--backup",
                bad_bk.to_str().unwrap(),
                "--file",
                "orbit/masters/stripped.wav",
                "--unsigned",
                "--out",
                r_bad.to_str().unwrap(),
            ],
            1,
        ))["error"],
        "BAD_STPF"
    );
    // Human-readable output on pass (covers Master digest, Policy hash, tx/ledger/transfers).
    let pass_text = cli(
        &[
            "verify",
            "orbit/masters/a.wav",
            "--brief",
            "orbit/briefs/a.json",
            "--policy",
            "orbit/trust/policy.json",
            "--validators",
            "trust/validators.toml",
        ],
        0,
    );
    assert!(String::from_utf8_lossy(&pass_text.stdout).contains("Review: PASS"));

    let _ = fs::remove_dir_all(&dir);
}
