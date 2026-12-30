use ed25519_dalek::{Signer, SigningKey};
use serde_json::json;
use sha2::{Digest, Sha256};
use stemproof_audio::arrangement::{Arrangement, Clip, Source, Track, UNITY};
use stemproof_package::{
    digest,
    grant::*,
    multitrack::{Manifest, Sidecar},
    rendition::{
        Rendition, RenditionDelivery, RenditionTransform, SCHEMA, TransformKind,
        delivery_file_digest,
    },
    riff,
    scalars::*,
    signatures,
};
use stemproof_verification::{
    findings::{Check, Status},
    rendition::{diff_summary, read_container, review as review_rendition},
    review::review,
};

fn key(label: &str) -> (SigningKey, Hash, Address<false>) {
    let seed: [u8; 32] = Sha256::digest(label.as_bytes()).into();
    let sk = SigningKey::from_bytes(&seed);
    let pub_raw = sk.verifying_key().to_bytes();
    (sk, Fixed(pub_raw), Address(pub_raw))
}

fn synth_mono(frames: usize, freq: f64) -> Vec<u8> {
    let mut pcm = Vec::with_capacity(frames * 2);
    for i in 0..frames {
        let s = (0.3 * (2.0 * std::f64::consts::PI * freq * (i as f64) / 48_000.0).sin() * 32_767.0)
            .round() as i16;
        pcm.extend_from_slice(&s.to_le_bytes());
    }
    pcm
}

fn build_fixture(flags: u16) -> (Vec<u8>, Vec<u8>, Vec<u8>, [u8; 32], Hash, Hash) {
    let frames = 24_000usize;
    let s0 = synth_mono(frames, 220.0);
    let src0 = Source::new(&s0, 1).unwrap();
    let mut packed = vec![1u8, 1u8];
    packed.extend_from_slice(&(s0.len() as u32).to_le_bytes());
    packed.extend_from_slice(&s0);

    let recipe = Arrangement {
        kind: if flags & 64 != 0 { 1 } else { 0 },
        frames: frames as u32,
        sources: 1,
        tracks: vec![Track {
            gain: UNITY,
            pan: 0,
            mute: false,
        }],
        clips: vec![Clip {
            source: 0,
            track: 0,
            from: 0,
            to: frames as u32,
            start: 0,
            fade_in: 0,
            fade_out: 0,
        }],
    };
    let recipe_bytes = recipe.encode().unwrap();
    let (master_pcm, _) = recipe.render(&[src0]).unwrap();
    let master_wav = riff::write(&master_pcm, None).unwrap();
    let master_digest = Fixed(stemproof_audio::pcm::stereo(&master_pcm).unwrap().digest());

    let (musician_sk, musician_pub, musician_addr) = key("rendition-musician");
    let (editor_sk, editor_pub, editor_addr) = key("rendition-editor");
    let editor_seed = Sha256::digest(b"rendition-editor").into();
    let network_id = Fixed(Sha256::digest(b"Test SDF Network ; September 2015").into());
    let checkout: Address<true> = Address([7u8; 32]);
    let native_sac: Address<true> = Address([8u8; 32]);
    let campaign_id = Fixed([1u8; 32]);
    let recipient_id = Fixed([2u8; 32]);
    let agreement = "Local rendition test grant.".to_string();

    let private_term = Terms::<32> {
        salt: Fixed([3u8; 32]),
        campaign_id,
        recipient_id,
        editor: editor_pub,
        use_code: 1,
        valid_from: Decimal(1_700_000_000),
        valid_until: Decimal(1_900_000_000),
        flags,
        initial_recipe: if flags & 64 != 0 {
            None
        } else {
            Some(digest::versioned(true, "arrangement", &[&recipe_bytes]))
        },
        agreement: agreement.clone(),
    };
    let grant_input = RecordingGrant {
        network_id,
        checkout,
        native_sac,
        asset: None,
        musician: musician_pub,
        payee: musician_addr.into(),
        payee_mux_id: None,
        source: Fixed(src0.digest),
        min_price: Decimal(1000),
        allowed_flags: flags,
        use_code: 1,
        valid_from: Decimal(1_700_000_000),
        valid_until: Decimal(1_900_000_000),
        agreement_digest: digest::agreement(&agreement),
        pq_key_id: None,
    };
    let grant_sig = Fixed(
        musician_sk
            .sign(&signatures::wallet_message(grant_input.digest(), "publish stem").0)
            .to_bytes(),
    );
    let item = Item {
        slot: 0,
        musician: musician_pub,
        source: Fixed(src0.digest),
        terms: digest::terms_for(&private_term, true),
        payee: musician_addr.into(),
        price: Decimal(1000),
        min_price: Decimal(1000),
        allowed_flags: flags,
        granted_flags: flags,
        valid_from: Decimal(1_700_000_000),
        valid_until: Decimal(1_900_000_000),
        use_code: 1,
        agreement_digest: digest::agreement(&agreement),
        grant_signature: grant_sig,
        payee_mux_id: None,
        pq_key_id: None,
        pq_sig: None,
        inline_pq_index: None,
        wallet_pq_binding_sig: None,
    };
    let mut manifest = Manifest {
        schema: "stemproof/manifest/3".into(),
        purchase: LicenseOrder {
            network_id,
            checkout,
            native_sac,
            asset: None,
            inline_pq_keys: Vec::new(),
            payer: editor_addr,
            order_id: Fixed([4u8; 32]),
            items: vec![item],
        },
        private_terms: vec![private_term],
        edition: stemproof_package::multitrack::Edition {
            hybrid: None,
            transaction_hash: Fixed([5u8; 32]),
            editor: editor_pub,
            recipe: hex::encode(&recipe_bytes),
            master_digest,
            signature: Fixed([0u8; 64]),
        },
        pq: None,
    };
    let ed_digest = manifest.edition_digest().unwrap();
    manifest.edition.signature = Fixed(editor_sk.sign(&ed_digest.0).to_bytes());
    let manifest_bytes = serde_json::to_vec(&manifest).unwrap();
    let sidecar = Sidecar::encode(&manifest_bytes, &packed, b"{}").unwrap();

    let brief = serde_json::to_vec(&json!({
        "schema": "stemproof/brief/1",
        "campaignId": hex::encode(campaign_id.0),
        "recipientId": hex::encode(recipient_id.0),
        "label": "Rendition Test",
        "useCode": 1,
        "useAt": "1750000000",
    }))
    .unwrap();
    (
        master_wav,
        sidecar,
        brief,
        editor_seed,
        ed_digest,
        master_digest,
    )
}

#[test]
fn signed_renditions_cover_all_transforms_errors_and_v1_parents() {
    let (master_wav, sidecar, brief, editor_seed, ed_digest, master_digest) =
        build_fixture(1 | 2 | 4 | 16 | 64);
    let editor_pub = Fixed(
        SigningKey::from_bytes(&editor_seed)
            .verifying_key()
            .to_bytes(),
    );
    let master_pcm = &master_wav[44..];

    let apply_gain = |db: f64, pcm: &[u8]| -> Vec<u8> {
        let g = 10f64.powf(db / 20.0);
        let mut out = Vec::with_capacity(pcm.len());
        for c in pcm.chunks_exact(2) {
            let s = f64::from(i16::from_le_bytes([c[0], c[1]]));
            out.extend_from_slice(&((s * g).round().clamp(-32768.0, 32767.0) as i16).to_le_bytes());
        }
        out
    };
    let gain_pcm = apply_gain(0.5, master_pcm);
    let gain_wav = riff::write(&gain_pcm, None).unwrap();

    // Unsigned gain edit must FAIL exact-PCM check with uniform_gain diagnostic.
    let unsigned_fail = review(&gain_wav, Some(&sidecar), &brief, &[], &[]);
    assert_eq!(unsigned_fail.overall, Status::Fail);
    let mm = unsigned_fail
        .findings
        .iter()
        .find(|f| f.reason.as_str() == "MASTER_MISMATCH")
        .unwrap();
    assert_eq!(mm.actual["diff"]["kind"], "uniform_gain");

    let sign_rend = |bytes: &[u8],
                     container: &str,
                     codec: &str,
                     transform: RenditionTransform,
                     frames: u32,
                     bitrate: Option<u32>| {
        let mut r = Rendition {
            schema: SCHEMA.into(),
            parent_edition_digest: ed_digest,
            parent_master_digest: master_digest,
            editor: editor_pub,
            delivery: RenditionDelivery {
                digest: delivery_file_digest(bytes),
                size_bytes: bytes.len() as u64,
                container: container.into(),
                codec: codec.into(),
                sample_rate: 48_000,
                channels: 2,
                frames,
                bitrate_kbps: bitrate,
            },
            transform,
            signature: Fixed([0u8; 64]),
        };
        r.sign_with_seed(&editor_seed).unwrap();
        serde_json::to_vec(&r).unwrap()
    };

    // Lossless WAV pass
    let lossless_json = sign_rend(
        &master_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::LosslessTranscode,
            gain_millibels: 0,
            head_trim_frames: 0,
            tail_trim_frames: 0,
        },
        24_000,
        None,
    );
    let ok_ll = review_rendition(&master_wav, &sidecar, &lossless_json, &brief, &[], &[]);
    assert!(
        ok_ll
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_MATCH" && f.status == Status::Pass)
    );

    // Gain +0.5 dB WAV pass
    let r_gain_bytes = sign_rend(
        &gain_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::Gain,
            gain_millibels: 50,
            head_trim_frames: 0,
            tail_trim_frames: 0,
        },
        24_000,
        None,
    );
    let r_gain_report = review_rendition(&gain_wav, &sidecar, &r_gain_bytes, &brief, &[], &[]);
    assert!(
        r_gain_report
            .findings
            .iter()
            .any(|f| f.check == Check::Audio
                && f.status == Status::Pass
                && f.reason.as_str() == "RENDITION_MATCH")
    );
    assert!(
        !r_gain_report
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "PCM_MATCH")
    );
    assert_eq!(r_gain_report.overall, Status::Unknown);

    // Wrong gain value fails RENDITION_TRANSFORM_MISMATCH
    let wrong_gain_json = sign_rend(
        &gain_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::Gain,
            gain_millibels: 300,
            head_trim_frames: 0,
            tail_trim_frames: 0,
        },
        24_000,
        None,
    );
    assert!(
        review_rendition(&gain_wav, &sidecar, &wrong_gain_json, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_TRANSFORM_MISMATCH")
    );

    // Trim WAV pass and mismatch
    let trim_pcm = master_pcm[480 * 4..master_pcm.len() - 240 * 4].to_vec();
    let trim_wav = riff::write(&trim_pcm, None).unwrap();
    let trim_json = sign_rend(
        &trim_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::Trim,
            gain_millibels: 0,
            head_trim_frames: 480,
            tail_trim_frames: 240,
        },
        (trim_pcm.len() / 4) as u32,
        None,
    );
    assert!(
        review_rendition(&trim_wav, &sidecar, &trim_json, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_MATCH" && f.status == Status::Pass)
    );
    let bad_trim_json = sign_rend(
        &trim_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::Trim,
            gain_millibels: 0,
            head_trim_frames: 100,
            tail_trim_frames: 620,
        },
        (trim_pcm.len() / 4) as u32,
        None,
    );
    assert!(
        review_rendition(&trim_wav, &sidecar, &bad_trim_json, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_TRANSFORM_MISMATCH")
    );

    // GainAndTrim WAV pass and mismatch
    let gt_pcm = apply_gain(0.5, &trim_pcm);
    let gt_wav = riff::write(&gt_pcm, None).unwrap();
    let gt_json = sign_rend(
        &gt_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::GainAndTrim,
            gain_millibels: 50,
            head_trim_frames: 480,
            tail_trim_frames: 240,
        },
        (gt_pcm.len() / 4) as u32,
        None,
    );
    assert!(
        review_rendition(&gt_wav, &sidecar, &gt_json, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_MATCH" && f.status == Status::Pass)
    );
    let bad_gt_json = sign_rend(
        &gt_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::GainAndTrim,
            gain_millibels: -200,
            head_trim_frames: 480,
            tail_trim_frames: 240,
        },
        (gt_pcm.len() / 4) as u32,
        None,
    );
    assert!(
        review_rendition(&gt_wav, &sidecar, &bad_gt_json, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_TRANSFORM_MISMATCH")
    );

    // Lossy claim on WAV container rejected
    let lossy_on_wav = sign_rend(
        &master_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::LossyTranscode,
            gain_millibels: 0,
            head_trim_frames: 0,
            tail_trim_frames: 0,
        },
        24_000,
        None,
    );
    assert!(
        review_rendition(&master_wav, &sidecar, &lossy_on_wav, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_TRANSFORM_MISMATCH")
    );

    // Lying lossless_transcode over gain_wav fails RENDITION_TRANSFORM_MISMATCH
    let lying_json = sign_rend(
        &gain_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::LosslessTranscode,
            gain_millibels: 0,
            head_trim_frames: 0,
            tail_trim_frames: 0,
        },
        24_000,
        None,
    );
    assert!(
        review_rendition(&gain_wav, &sidecar, &lying_json, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_TRANSFORM_MISMATCH")
    );

    // Valid signed MP3 lossy rendition & 1-bit tamper
    let fake_mp3 = [
        b"ID3\x04\x00\x00\x00\x00\x00\x00".as_slice(),
        &[0xFF, 0xFB, 0xE0, 0x00, 1, 2, 3, 4],
    ]
    .concat();
    let mp3_json = sign_rend(
        &fake_mp3,
        "mp3",
        "mp3",
        RenditionTransform {
            kind: TransformKind::LossyTranscode,
            gain_millibels: 0,
            head_trim_frames: 0,
            tail_trim_frames: 0,
        },
        24_000,
        Some(320),
    );
    assert!(
        review_rendition(&fake_mp3, &sidecar, &mp3_json, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_MATCH" && f.status == Status::Pass)
    );
    let mut bad_mp3 = fake_mp3.clone();
    *bad_mp3.last_mut().unwrap() ^= 1;
    assert!(
        review_rendition(&bad_mp3, &sidecar, &mp3_json, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_MISMATCH")
    );

    // Bad rendition JSON, bad backup, bad signature, parent mismatch, locked permissions
    assert!(
        review_rendition(&master_wav, &sidecar, b"{}", &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "BAD_RENDITION")
    );
    assert!(
        review_rendition(&master_wav, b"NOPE", &lossless_json, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "BAD_STPF")
    );
    let mut bad_sig: serde_json::Value = serde_json::from_slice(&lossless_json).unwrap();
    bad_sig["signature"] = json!("00".repeat(64));
    assert!(
        review_rendition(
            &master_wav,
            &sidecar,
            &serde_json::to_vec(&bad_sig).unwrap(),
            &brief,
            &[],
            &[]
        )
        .findings
        .iter()
        .any(|f| f.reason.as_str() == "BAD_RENDITION_SIGNATURE")
    );

    let (_mw, locked_sidecar, locked_brief, locked_seed, locked_ed, locked_md) =
        build_fixture(1 | 2);
    let locked_pub = Fixed(
        SigningKey::from_bytes(&locked_seed)
            .verifying_key()
            .to_bytes(),
    );
    let mut locked_rend: Rendition = serde_json::from_slice(&r_gain_bytes).unwrap();
    locked_rend.parent_edition_digest = locked_ed;
    locked_rend.parent_master_digest = locked_md;
    locked_rend.editor = locked_pub;
    locked_rend.sign_with_seed(&locked_seed).unwrap();
    let denied = review_rendition(
        &gain_wav,
        &locked_sidecar,
        &serde_json::to_vec(&locked_rend).unwrap(),
        &locked_brief,
        &[],
        &[],
    );
    assert!(
        denied
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "PERMISSION_DENIED")
    );

    // Parent mismatch (locked rendition checked against unlocked sidecar)
    let mismatch = review_rendition(
        &gain_wav,
        &sidecar,
        &serde_json::to_vec(&locked_rend).unwrap(),
        &brief,
        &[],
        &[],
    );
    assert!(
        mismatch
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_PARENT_MISMATCH")
    );

    // diff_summary strings across all kinds
    for (a, b, needle) in [
        (master_pcm, master_pcm, "identical"),
        (master_pcm, &gain_pcm, "uniform_gain"),
        (master_pcm, &trim_pcm, "exact_trim_or_shift"),
    ] {
        let s = diff_summary(&stemproof_audio::diff::analyze(a, b));
        assert!(s.contains(needle) || s.contains("digest"), "{s}");
    }
    let mut flipped = master_pcm.to_vec();
    flipped[0] ^= 1;
    assert!(
        diff_summary(&stemproof_audio::diff::analyze(master_pcm, &flipped)).contains("sample_edit")
    );
    assert!(
        diff_summary(&stemproof_audio::diff::analyze(
            master_pcm,
            &vec![0u8; master_pcm.len()]
        ))
        .contains("different_audio")
    );

    // v1 STPF\x01\0 parent rendition check using checked-in fixtures/masters/a.wav
    let a_wav = std::fs::read("../../fixtures/masters/a.wav").unwrap();
    let a_stpf = riff::read(&a_wav).unwrap().1.unwrap();
    let a_brief = std::fs::read("../../fixtures/briefs/a.json").unwrap();
    let bad_v1 = review_rendition(&a_wav, a_stpf, &lossless_json, &a_brief, &[], &[]);
    assert!(
        bad_v1
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_PARENT_MISMATCH")
    );

    // read_container works on FLAC (canonical 48kHz stereo with/without embedded evidence)
    let tone_flac = include_bytes!("../../../tests/setup/audio/tone.flac");
    assert!(read_container(tone_flac).is_err()); // stereo 44.1kHz fails canonical stereo 48kHz check

    let mut flac_bytes = Vec::new();
    flac_bytes.extend_from_slice(b"fLaC");
    flac_bytes.push(0x80);
    flac_bytes.extend_from_slice(&[0, 0, 34]);
    let mut si = [0u8; 34];
    si[0..2].copy_from_slice(&16u16.to_be_bytes());
    si[2..4].copy_from_slice(&16u16.to_be_bytes());
    si[10] = (48_000u32 >> 12) as u8;
    si[11] = (48_000u32 >> 4) as u8;
    si[12] = ((48_000u32 as u8) << 4) | (1 << 1);
    si[13] = 15 << 4;
    si[14..18].copy_from_slice(&16u32.to_be_bytes());
    flac_bytes.extend_from_slice(&si);
    let mut frame = vec![0xFF, 0xF8, 0x6A, 0x18, 0x00, 0x0F]; // bs=16, 48k, 2ch indep, 16b, frame 0, len=15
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
    // Two CONSTANT subframes (type 0, no wasted, 16-bit signed value 0): 1+6+1+16 = 24 bits each
    frame.extend_from_slice(&[0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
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
    flac_bytes.extend_from_slice(&frame);
    let rc_plain = read_container(&flac_bytes).unwrap();
    assert_eq!(rc_plain.pcm.len(), 64);
    assert!(rc_plain.embedded.is_none());
    let flac_with_ev = stemproof_package::flac_evidence::write(&flac_bytes, &sidecar).unwrap();
    let rc_ev = read_container(&flac_with_ev).unwrap();
    assert_eq!(rc_ev.embedded.as_deref(), Some(sidecar.as_slice()));

    // diff_summary covers LossyOrProcessing
    let mut noisy = master_pcm.to_vec();
    for (i, c) in noisy.chunks_exact_mut(2).enumerate() {
        let s = i32::from(i16::from_le_bytes([c[0], c[1]]));
        let n = ((i.wrapping_mul(1103515245).wrapping_add(12345) >> 16) % 401) as i32 - 200;
        c.copy_from_slice(&((s + n).clamp(-32768, 32767) as i16).to_le_bytes());
    }
    assert!(
        diff_summary(&stemproof_audio::diff::analyze(master_pcm, &noisy))
            .contains("lossy_or_processing")
    );

    // verify_lossless_transform error paths: corrupt WAV, wrong metadata rate, mono WAV, overlong trim & gain+trim
    let corrupt_wav = b"RIFF\x04\0\0\0WAVE".to_vec();
    let r_corrupt = sign_rend(
        &corrupt_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::LosslessTranscode,
            gain_millibels: 0,
            head_trim_frames: 0,
            tail_trim_frames: 0,
        },
        24_000,
        None,
    );
    assert!(
        review_rendition(&corrupt_wav, &sidecar, &r_corrupt, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_TRANSFORM_MISMATCH")
    );

    let mut wrong_meta: serde_json::Value = serde_json::from_slice(&lossless_json).unwrap();
    wrong_meta["delivery"]["sampleRate"] = json!(44_100);
    let mut wrong_meta_r: Rendition = serde_json::from_value(wrong_meta).unwrap();
    wrong_meta_r.sign_with_seed(&editor_seed).unwrap();
    assert!(
        review_rendition(
            &master_wav,
            &sidecar,
            &serde_json::to_vec(&wrong_meta_r).unwrap(),
            &brief,
            &[],
            &[]
        )
        .findings
        .iter()
        .any(|f| f.reason.as_str() == "RENDITION_TRANSFORM_MISMATCH")
    );

    let mono_wav = riff::write(&synth_mono(24_000, 220.0), None).unwrap();
    let r_mono = sign_rend(
        &mono_wav,
        "wav",
        "pcm",
        RenditionTransform {
            kind: TransformKind::LosslessTranscode,
            gain_millibels: 0,
            head_trim_frames: 0,
            tail_trim_frames: 0,
        },
        24_000,
        None,
    );
    assert!(
        review_rendition(&mono_wav, &sidecar, &r_mono, &brief, &[], &[])
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "RENDITION_TRANSFORM_MISMATCH")
    );

    for kind in [TransformKind::Trim, TransformKind::GainAndTrim] {
        let r_over = sign_rend(
            &master_wav,
            "wav",
            "pcm",
            RenditionTransform {
                kind,
                gain_millibels: if kind == TransformKind::GainAndTrim {
                    50
                } else {
                    0
                },
                head_trim_frames: 20_000,
                tail_trim_frames: 20_000,
            },
            24_000,
            None,
        );
        assert!(
            review_rendition(&master_wav, &sidecar, &r_over, &brief, &[], &[])
                .findings
                .iter()
                .any(|f| f.reason.as_str() == "RENDITION_TRANSFORM_MISMATCH")
        );
    }
}
