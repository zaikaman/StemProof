use stemproof_audio::pcm::{mono, stereo};
use stemproof_package::{evidence::Evidence, limits, riff, scalars::record};

fn size(b: &mut [u8]) {
    let n = (b.len() - 8) as u32;
    b[4..8].copy_from_slice(&n.to_le_bytes());
}

#[test]
fn riff_limits() {
    let mut wav = riff::write(&[0; 4], None).unwrap();
    for count in 3..=65 {
        wav.extend_from_slice(b"JUNK\0\0\0\0");
        size(&mut wav);
        if count >= 63 {
            assert_eq!(riff::read(&wav).is_ok(), count <= 64);
        }
    }
    for n in [limits::WAV - 1, limits::WAV, limits::WAV + 1] {
        let mut wav = riff::write(&[0; 4], None).unwrap();
        wav.extend_from_slice(b"JUNK");
        wav.extend_from_slice(&((n - 56) as u32).to_le_bytes());
        wav.resize(n, 0);
        size(&mut wav);
        // A valid RIFF is always even. One byte below the cap lacks its odd pad.
        match n.cmp(&limits::WAV) {
            std::cmp::Ordering::Less => assert_eq!(riff::read(&wav).unwrap_err(), "BAD_PADDING"),
            std::cmp::Ordering::Greater => assert_eq!(riff::read(&wav).unwrap_err(), "BAD_RIFF"),
            _ => assert!(riff::read(&wav).is_ok()),
        }
    }
    let mut wav = riff::write(&[0; 4], None).unwrap();
    wav[40..44].copy_from_slice(&u32::MAX.to_le_bytes());
    assert_eq!(riff::read(&wav).unwrap_err(), "SHORT_CHUNK");
}

#[test]
fn field_lengths_before_copy() {
    let caps = limits::FIELDS;
    for (i, max) in caps.into_iter().enumerate() {
        for n in [max - 1, max, max + 1, u32::MAX as usize] {
            let mut raw = b"STPF\x01\0".to_vec();
            raw.resize(6 + 4 * i, 0);
            raw.extend_from_slice(&(n as u32).to_le_bytes());
            if n > max {
                assert!(matches!(Evidence::parse(&raw), Err("FIELD_LIMIT")));
            } else {
                raw.resize(26 + n, 0);
                let parsed = Evidence::parse(&raw).unwrap();
                assert_eq!(parsed.encode().unwrap(), raw);
            }
        }
    }
    let buf = vec![0; limits::EVIDENCE + 1];
    for n in [limits::EVIDENCE - 1, limits::EVIDENCE, limits::EVIDENCE + 1] {
        assert_eq!(
            riff::write(&[0; 4], Some(&buf[..n])).is_ok(),
            n <= limits::EVIDENCE
        );
    }
    let mut evidence = b"STPF\x01\0".to_vec();
    evidence.resize(limits::EVIDENCE, 0);
    assert_eq!(Evidence::parse(&evidence).err(), Some("TRAILING_DATA"));
    evidence.push(0);
    assert_eq!(Evidence::parse(&evidence).err(), Some("BAD_STPF"));
    for n in [limits::MONO - 1, limits::MONO, limits::MONO + 1] {
        assert_eq!(mono(&buf[..n], 48000, 1).is_ok(), n == limits::MONO);
    }
    let stereo_cap = limits::MONO * 2;
    for n in [stereo_cap - 1, stereo_cap, stereo_cap + 1] {
        assert_eq!(stereo(&buf[..n]).is_ok(), n == stereo_cap);
    }
}
#[test]
fn json_depth_and_size() {
    for n in [15, 16, 17] {
        let s = format!("{}\"[\\\"]\"{}", "[".repeat(n), "]".repeat(n));
        assert_eq!(record::<serde_json::Value>(s.as_bytes()).is_ok(), n <= 16);
    }
    for n in [limits::RECORD - 1, limits::RECORD, limits::RECORD + 1] {
        for text in ["a", "é"] {
            let value = format!(
                "\"{}{}\"",
                text.repeat((n - 2) / text.len()),
                "a".repeat((n - 2) % text.len())
            );
            assert_eq!(value.len(), n);
            assert_eq!(
                record::<serde_json::Value>(value.as_bytes()).is_ok(),
                n <= limits::RECORD
            );
        }
    }
}

#[test]
fn sidecar_budget_precedes_content_validation() {
    use stemproof_package::multitrack::{MAX_SIDECAR, Sidecar};
    let bytes = vec![0; MAX_SIDECAR + 1];
    for n in [MAX_SIDECAR - 1, MAX_SIDECAR, MAX_SIDECAR + 1] {
        let expected = if n > MAX_SIDECAR {
            "FIELD_LIMIT"
        } else {
            "BAD_STPF"
        };
        assert_eq!(Sidecar::decode(&bytes[..n]).err(), Some(expected));
    }
}
