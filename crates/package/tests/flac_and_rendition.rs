use ed25519_dalek::SigningKey;
use sha2::{Digest, Sha256};
use stemproof_package::{
    flac_evidence,
    rendition::{
        Rendition, RenditionDelivery, RenditionTransform, SCHEMA, TransformKind,
        delivery_file_digest, sniff_container,
    },
    scalars::Fixed,
};

#[test]
fn flac_evidence_validates_magic_and_round_trips() {
    let tone = include_bytes!("../../../tests/setup/audio/tone.flac");
    assert_eq!(flac_evidence::read(tone).unwrap(), None);
    assert_eq!(flac_evidence::write(tone, b"").unwrap_err(), "BAD_EVIDENCE");
    assert_eq!(flac_evidence::write(tone, b"NOPE").unwrap_err(), "BAD_STPF");

    let ev_v1 = b"STPF\x01\0payload".to_vec();
    let embedded_v1 = flac_evidence::write(tone, &ev_v1).unwrap();
    assert_eq!(flac_evidence::read(&embedded_v1).unwrap(), Some(ev_v1));

    let ev_v2 = b"STPF\x02payload-v2".to_vec();
    let embedded_v2 = flac_evidence::write(&embedded_v1, &ev_v2).unwrap();
    assert_eq!(flac_evidence::read(&embedded_v2).unwrap(), Some(ev_v2));
}

#[test]
fn rendition_sniffs_containers_validates_shapes_permissions_and_signatures() {
    assert_eq!(sniff_container(b"RIFF\x04\0\0\0WAVE"), Some(("wav", "pcm")));
    assert_eq!(sniff_container(b"fLaC\0\0\0\0"), Some(("flac", "flac")));
    let mut opus = [0u8; 40];
    opus[..4].copy_from_slice(b"OggS");
    opus[28..36].copy_from_slice(b"OpusHead");
    assert_eq!(sniff_container(&opus), Some(("ogg", "opus")));
    let mut vorbis = [0u8; 40];
    vorbis[..4].copy_from_slice(b"OggS");
    vorbis[28..35].copy_from_slice(b"\x01vorbis");
    assert_eq!(sniff_container(&vorbis), Some(("ogg", "vorbis")));
    let mut ogg_generic = [0u8; 40];
    ogg_generic[..4].copy_from_slice(b"OggS");
    assert_eq!(sniff_container(&ogg_generic), Some(("ogg", "ogg")));
    assert_eq!(sniff_container(b"ID3\x04\0\0"), Some(("mp3", "mp3")));
    assert_eq!(
        sniff_container(&[0xFF, 0xFB, 0x90, 0x00]),
        Some(("mp3", "mp3"))
    );
    assert_eq!(
        sniff_container(&[0xFF, 0xF1, 0x50, 0x80]),
        Some(("aac", "aac"))
    );
    assert_eq!(sniff_container(b"\0\0\0\x18ftypM4A "), Some(("m4a", "aac")));
    assert_eq!(sniff_container(b"NOPE"), None);

    for kind in [
        TransformKind::LosslessTranscode,
        TransformKind::LossyTranscode,
        TransformKind::Gain,
        TransformKind::Trim,
        TransformKind::GainAndTrim,
    ] {
        assert!(!kind.as_str().is_empty());
    }

    let seed: [u8; 32] = Sha256::digest(b"pkg-rendition-editor").into();
    let other_seed: [u8; 32] = Sha256::digest(b"pkg-rendition-other").into();
    let pub_key = Fixed(SigningKey::from_bytes(&seed).verifying_key().to_bytes());
    let mut rend = Rendition {
        schema: SCHEMA.into(),
        parent_edition_digest: Fixed([1u8; 32]),
        parent_master_digest: Fixed([2u8; 32]),
        editor: pub_key,
        delivery: RenditionDelivery {
            digest: delivery_file_digest(b"fLaC1234"),
            size_bytes: 8,
            container: "flac".into(),
            codec: "flac".into(),
            sample_rate: 48_000,
            channels: 2,
            frames: 100,
            bitrate_kbps: None,
        },
        transform: RenditionTransform {
            kind: TransformKind::GainAndTrim,
            gain_millibels: 50,
            head_trim_frames: 10,
            tail_trim_frames: 5,
        },
        signature: Fixed([0u8; 64]),
    };
    rend.validate_shape().unwrap();
    rend.sign_with_seed(&seed).unwrap();
    rend.verify_signature().unwrap();
    assert_eq!(
        rend.sign_with_seed(&other_seed).unwrap_err(),
        "WRONG_EDITOR"
    );
    let raw = serde_json::to_vec(&rend).unwrap();
    assert_eq!(Rendition::decode(&raw).unwrap(), rend);

    // Permissions matrix
    assert_eq!(
        rend.check_permissions(&[]).unwrap_err(),
        "PERMISSION_DENIED"
    );
    assert_eq!(
        rend.check_permissions(&[1 | 2]).unwrap_err(),
        "PERMISSION_DENIED"
    );
    assert_eq!(
        rend.check_permissions(&[1 | 4 | 64]).unwrap_err(),
        "PERMISSION_DENIED"
    );
    assert_eq!(
        rend.check_permissions(&[1 | 16 | 64]).unwrap_err(),
        "PERMISSION_DENIED"
    );
    rend.check_permissions(&[1 | 4 | 16 | 64]).unwrap();

    // Shape rejections
    let mut bad = rend.clone();
    bad.schema = "bad".into();
    assert_eq!(bad.validate_shape().unwrap_err(), "BAD_RENDITION");
    let mut bad = rend.clone();
    bad.delivery.container = "mp3".into();
    bad.transform = RenditionTransform {
        kind: TransformKind::LosslessTranscode,
        gain_millibels: 0,
        head_trim_frames: 0,
        tail_trim_frames: 0,
    };
    assert_eq!(bad.validate_shape().unwrap_err(), "BAD_RENDITION");
    let mut bad = rend.clone();
    bad.delivery.sample_rate = 100;
    assert_eq!(bad.validate_shape().unwrap_err(), "BAD_RENDITION");
    let mut bad = rend.clone();
    bad.transform.gain_millibels = 0;
    assert_eq!(bad.validate_shape().unwrap_err(), "BAD_RENDITION");
    let mut bad = rend.clone();
    bad.signature.0[0] ^= 1;
    assert_eq!(
        bad.verify_signature().unwrap_err(),
        "BAD_RENDITION_SIGNATURE"
    );
}
