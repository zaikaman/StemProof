use stemproof_audio::pcm::{mono, stereo};
use stemproof_package::{evidence::Evidence, riff, scalars::record};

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
    for n in [(40 << 20) - 1, 40 << 20, (40 << 20) + 1] {
        let mut wav = riff::write(&[0; 4], None).unwrap();
        wav.extend_from_slice(b"JUNK");
        wav.extend_from_slice(&((n - 56) as u32).to_le_bytes());
        wav.resize(n, 0);
        size(&mut wav);
        // A valid RIFF is always even. One byte below the cap lacks its odd pad.
        match n.cmp(&(40 << 20)) {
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
    let caps = [131072, 2880000, 2880000, 2880000, 20 << 20];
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
    let buf = vec![0; (32 << 20) + 1];
    for n in [(32 << 20) - 1, 32 << 20, (32 << 20) + 1] {
        assert_eq!(riff::write(&[0; 4], Some(&buf[..n])).is_ok(), n <= 32 << 20);
    }
    for n in [2879999, 2880000, 2880001] {
        assert_eq!(mono(&buf[..n], 48000, 1).is_ok(), n == 2880000);
    }
    for n in [5759999, 5760000, 5760001] {
        assert_eq!(stereo(&buf[..n]).is_ok(), n == 5760000);
    }
}
#[test]
fn json_depth_and_size() {
    for n in [15, 16, 17] {
        let s = format!("{}\"[\\\"]\"{}", "[".repeat(n), "]".repeat(n));
        assert_eq!(record::<serde_json::Value>(s.as_bytes()).is_ok(), n <= 16);
    }
    for n in [131071, 131072, 131073] {
        let mut s = b"{}".to_vec();
        s.resize(n, b' ');
        assert_eq!(record::<serde_json::Value>(&s).is_ok(), n <= 131072);
    }
}
