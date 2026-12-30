use stemproof_audio::{
    diff::{self, DiffKind},
    flac, ingest,
};

fn build_wav(
    rate: u32,
    channels: u16,
    bits: u16,
    audio_format: u16,
    data: &[u8],
    extra_chunk: Option<(&[u8; 4], &[u8])>,
) -> Vec<u8> {
    let block_align = channels * (bits / 8);
    let byte_rate = rate * u32::from(block_align);
    let mut body = Vec::new();
    body.extend_from_slice(b"WAVEfmt ");
    body.extend_from_slice(&16u32.to_le_bytes());
    body.extend_from_slice(&audio_format.to_le_bytes());
    body.extend_from_slice(&channels.to_le_bytes());
    body.extend_from_slice(&rate.to_le_bytes());
    body.extend_from_slice(&byte_rate.to_le_bytes());
    body.extend_from_slice(&block_align.to_le_bytes());
    body.extend_from_slice(&bits.to_le_bytes());
    if let Some((id, payload)) = extra_chunk {
        body.extend_from_slice(id);
        body.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        body.extend_from_slice(payload);
        if payload.len() % 2 == 1 {
            body.push(0);
        }
    }
    body.extend_from_slice(b"data");
    body.extend_from_slice(&(data.len() as u32).to_le_bytes());
    body.extend_from_slice(data);
    let mut out = Vec::with_capacity(8 + body.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.extend_from_slice(&body);
    out
}

fn build_extensible_wav(
    rate: u32,
    channels: u16,
    bits: u16,
    subtype: &[u8; 16],
    data: &[u8],
) -> Vec<u8> {
    let block_align = channels * (bits / 8);
    let byte_rate = rate * u32::from(block_align);
    let mut fmt = Vec::with_capacity(40);
    fmt.extend_from_slice(&0xFFFEu16.to_le_bytes());
    fmt.extend_from_slice(&channels.to_le_bytes());
    fmt.extend_from_slice(&rate.to_le_bytes());
    fmt.extend_from_slice(&byte_rate.to_le_bytes());
    fmt.extend_from_slice(&block_align.to_le_bytes());
    fmt.extend_from_slice(&bits.to_le_bytes());
    fmt.extend_from_slice(&22u16.to_le_bytes());
    fmt.extend_from_slice(&bits.to_le_bytes());
    fmt.extend_from_slice(&0u32.to_le_bytes());
    fmt.extend_from_slice(subtype);
    let mut body = Vec::new();
    body.extend_from_slice(b"WAVEfmt ");
    body.extend_from_slice(&(fmt.len() as u32).to_le_bytes());
    body.extend_from_slice(&fmt);
    body.extend_from_slice(b"data");
    body.extend_from_slice(&(data.len() as u32).to_le_bytes());
    body.extend_from_slice(data);
    let mut out = Vec::with_capacity(8 + body.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(body.len() as u32).to_le_bytes());
    out.extend_from_slice(&body);
    out
}

struct BitWriter {
    bytes: Vec<u8>,
    buf: u64,
    bits: u8,
}

impl BitWriter {
    fn new() -> Self {
        Self {
            bytes: Vec::new(),
            buf: 0,
            bits: 0,
        }
    }
    fn write_bits(&mut self, val: u64, count: u8) {
        for i in (0..count).rev() {
            let bit = (val >> i) & 1;
            self.buf = (self.buf << 1) | bit;
            self.bits += 1;
            if self.bits == 8 {
                self.bytes.push(self.buf as u8);
                self.buf = 0;
                self.bits = 0;
            }
        }
    }
    fn write_signed(&mut self, val: i64, count: u8) {
        let mask = if count == 64 {
            u64::MAX
        } else {
            (1u64 << count) - 1
        };
        self.write_bits((val as u64) & mask, count);
    }
    fn write_unary(&mut self, zeros: u32) {
        for _ in 0..zeros {
            self.write_bits(0, 1);
        }
        self.write_bits(1, 1);
    }
    fn align_byte(&mut self) {
        if self.bits > 0 {
            self.bytes.push((self.buf << (8 - self.bits)) as u8);
            self.buf = 0;
            self.bits = 0;
        }
    }
}

fn flac_crc8(bytes: &[u8]) -> u8 {
    let mut crc = 0u8;
    for &b in bytes {
        crc ^= b;
        for _ in 0..8 {
            crc = if crc & 0x80 != 0 {
                (crc << 1) ^ 0x07
            } else {
                crc << 1
            };
        }
    }
    crc
}

fn flac_crc16(bytes: &[u8]) -> u16 {
    let mut crc = 0u16;
    for &b in bytes {
        crc ^= u16::from(b) << 8;
        for _ in 0..8 {
            crc = if crc & 0x8000 != 0 {
                (crc << 1) ^ 0x8005
            } else {
                crc << 1
            };
        }
    }
    crc
}

fn make_streaminfo(rate: u32, ch: u8, bps: u8, total: u64, block_size: u16) -> [u8; 34] {
    let mut si = [0u8; 34];
    si[0..2].copy_from_slice(&block_size.to_be_bytes());
    si[2..4].copy_from_slice(&block_size.to_be_bytes());
    si[10] = (rate >> 12) as u8;
    si[11] = (rate >> 4) as u8;
    si[12] = ((rate as u8) << 4) | ((ch - 1) << 1) | ((bps - 1) >> 4);
    si[13] = ((bps - 1) << 4) | ((total >> 32) as u8 & 0x0F);
    si[14..18].copy_from_slice(&(total as u32).to_be_bytes());
    si
}

fn write_rice_residuals(bw: &mut BitWriter, residuals: &[i32], method5: bool, k: u8) {
    bw.write_bits(u64::from(method5), 2);
    bw.write_bits(0, 4); // partition order 0
    bw.write_bits(u64::from(k), if method5 { 5 } else { 4 });
    for &r in residuals {
        let folded = if r >= 0 {
            (r as u64) << 1
        } else {
            ((!r) as u64) << 1 | 1
        };
        let q = (folded >> k) as u32;
        let rem = folded & ((1u64 << k) - 1);
        bw.write_unary(q);
        bw.write_bits(rem, k);
    }
}

fn make_flac_frame(
    rate: u32,
    bps: u8,
    ch_assign: u8,
    block_size: usize,
    write_subframes: impl FnOnce(&mut BitWriter),
) -> Vec<u8> {
    let mut bw = BitWriter::new();
    bw.write_bits(0x3FFE, 14);
    bw.write_bits(0, 1);
    bw.write_bits(0, 1); // fixed blocking
    let bs_code = match block_size {
        192 => 1,
        576 => 2,
        16 => 6,
        _ => 7,
    };
    bw.write_bits(bs_code, 4);
    let sr_code = match rate {
        48_000 => 10,
        44_100 => 9,
        _ => 13,
    };
    bw.write_bits(sr_code, 4);
    bw.write_bits(u64::from(ch_assign), 4);
    let ss_code = match bps {
        8 => 1,
        16 => 4,
        24 => 6,
        _ => 0,
    };
    bw.write_bits(ss_code, 3);
    bw.write_bits(0, 1);
    bw.write_bits(0, 8); // frame 0
    if bs_code == 6 {
        bw.write_bits((block_size - 1) as u64, 8);
    } else if bs_code == 7 {
        bw.write_bits((block_size - 1) as u64, 16);
    }
    if sr_code == 13 {
        bw.write_bits(u64::from(rate), 16);
    }
    let crc8 = flac_crc8(&bw.bytes);
    bw.write_bits(u64::from(crc8), 8);
    write_subframes(&mut bw);
    bw.align_byte();
    let crc16 = flac_crc16(&bw.bytes);
    bw.write_bits(u64::from(crc16), 16);
    bw.bytes
}

fn wrap_flac(rate: u32, ch: u8, bps: u8, total: u64, block_size: u16, frame: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend_from_slice(b"fLaC");
    out.push(0x80);
    out.extend_from_slice(&[0, 0, 34]);
    out.extend_from_slice(&make_streaminfo(rate, ch, bps, total, block_size));
    out.extend_from_slice(frame);
    out
}

fn synth_stereo_48k(frames: usize) -> Vec<u8> {
    let mut pcm = Vec::with_capacity(frames * 4);
    for i in 0..frames {
        let t = (i as f64) / 48_000.0;
        let l = (0.45 * (2.0 * std::f64::consts::PI * 220.0 * t).sin()
            + 0.2 * (2.0 * std::f64::consts::PI * 523.25 * t).sin())
            * 32_767.0;
        let r = (0.45 * (2.0 * std::f64::consts::PI * 330.0 * t).sin()
            + 0.2 * (2.0 * std::f64::consts::PI * 659.25 * t).sin())
            * 32_767.0;
        pcm.extend_from_slice(&(l.round() as i16).to_le_bytes());
        pcm.extend_from_slice(&(r.round() as i16).to_le_bytes());
    }
    pcm
}

fn build_aiff_16be_stereo(rate: u32, frames: usize) -> Vec<u8> {
    let mut comm = Vec::with_capacity(18);
    comm.extend_from_slice(&2u16.to_be_bytes());
    comm.extend_from_slice(&(frames as u32).to_be_bytes());
    comm.extend_from_slice(&16u16.to_be_bytes());
    comm.extend_from_slice(&(16383u16 + 15).to_be_bytes());
    comm.extend_from_slice(&(u64::from(rate) << 48).to_be_bytes());

    let mut ssnd = Vec::with_capacity(8 + 2 + frames * 4);
    ssnd.extend_from_slice(&2u32.to_be_bytes());
    ssnd.extend_from_slice(&0u32.to_be_bytes());
    ssnd.extend_from_slice(&[0u8; 2]);
    for i in 0..frames {
        let s = (((i * 257) % 20_000) as i16).wrapping_sub(10_000);
        ssnd.extend_from_slice(&s.to_be_bytes());
        ssnd.extend_from_slice(&(-s).to_be_bytes());
    }

    let mut body = Vec::new();
    body.extend_from_slice(b"AIFF");
    body.extend_from_slice(b"NAME");
    body.extend_from_slice(&1u32.to_be_bytes());
    body.extend_from_slice(&[b'x', 0]);
    body.extend_from_slice(b"COMM");
    body.extend_from_slice(&(comm.len() as u32).to_be_bytes());
    body.extend_from_slice(&comm);
    body.extend_from_slice(b"SSND");
    body.extend_from_slice(&(ssnd.len() as u32).to_be_bytes());
    body.extend_from_slice(&ssnd);

    let mut out = Vec::with_capacity(8 + body.len());
    out.extend_from_slice(b"FORM");
    out.extend_from_slice(&(body.len() as u32).to_be_bytes());
    out.extend_from_slice(&body);
    out
}

#[test]
fn real_committed_flac_and_aiff_fixtures_decode_and_normalize() {
    let tone_flac = include_bytes!("../../../tests/setup/audio/tone.flac");
    let ing_flac = ingest::ingest_bytes(tone_flac, false).unwrap();
    assert_eq!(ing_flac.source_format, "flac");
    assert_eq!(ing_flac.channels, 2);
    assert!(ing_flac.frames > 0);
    assert!(ing_flac.converted);

    let tone_aiff = include_bytes!("../../../tests/setup/audio/tone.aiff");
    let ing_aiff = ingest::ingest_bytes(tone_aiff, false).unwrap();
    assert_eq!(ing_aiff.source_format, "aiff");
    assert!(ing_aiff.frames > 0);
    assert!(ing_aiff.converted);

    let mp3 = include_bytes!("../../../tests/setup/audio/tone.mp3");
    assert_eq!(
        ingest::ingest_bytes(mp3, false).unwrap_err(),
        "UNSUPPORTED_FORMAT"
    );
    assert_eq!(ingest::ingest_bytes(&[], false).unwrap_err(), "PCM_LENGTH");
}

#[test]
fn flac_decoder_covers_all_subframes_stereo_modes_and_errors() {
    let bs = 16usize;

    // 1. CONSTANT + wasted bits + canonical stereo 48kHz (ch_assign=1).
    let f_const = make_flac_frame(48_000, 16, 1, bs, |bw| {
        // left: CONSTANT value 100, 1 wasted bit -> decoded 200
        bw.write_bits(0, 1);
        bw.write_bits(0, 6);
        bw.write_bits(1, 1); // wasted flag
        bw.write_unary(0); // wasted = 1
        bw.write_signed(100, 15);
        // right: VERBATIM
        bw.write_bits(0, 1);
        bw.write_bits(1, 6);
        bw.write_bits(0, 1);
        for i in 0..bs {
            bw.write_signed(-(i as i64) * 10, 16);
        }
    });
    let flac_const = wrap_flac(48_000, 2, 16, bs as u64, bs as u16, &f_const);
    let (pcm, ev) = flac::decode_canonical_stereo(&flac_const).unwrap();
    assert!(ev.is_none());
    assert_eq!(i16::from_le_bytes([pcm[0], pcm[1]]), 200);
    assert_eq!(i16::from_le_bytes([pcm[6], pcm[7]]), -10);
    let ing_exact = ingest::ingest_bytes(&flac_const, false).unwrap();
    assert_eq!(ing_exact.source_format, "flac");
    assert_eq!(ing_exact.frames, bs as u32);
    let ing_mono = ingest::ingest_bytes(&flac_const, true).unwrap();
    assert_eq!(ing_mono.channels, 1);

    // 2. Left-side stereo (ch_assign=8) with FIXED orders 0..=4 via separate frames or order 2 + Rice escape.
    for order in 0u8..=4 {
        let f_fix = make_flac_frame(44_100, 16, 8, bs, |bw| {
            bw.write_bits(0, 1);
            bw.write_bits(u64::from(8 + order), 6);
            bw.write_bits(0, 1);
            for i in 0..usize::from(order) {
                bw.write_signed(i as i64 * 5, 16);
            }
            let res: Vec<i32> = (0..(bs - usize::from(order)))
                .map(|i| (i as i32) - 4)
                .collect();
            write_rice_residuals(bw, &res, order >= 3, 2);
            // side channel (17 bps): CONSTANT 3
            bw.write_bits(0, 1);
            bw.write_bits(0, 6);
            bw.write_bits(0, 1);
            bw.write_signed(3, 17);
        });
        let raw = wrap_flac(44_100, 2, 16, bs as u64, bs as u16, &f_fix);
        let dec = flac::decode(&raw).unwrap();
        assert_eq!(dec.frames, bs);
        assert_eq!(dec.samples_i32[0] - dec.samples_i32[1], 3);
    }

    // 3. Right-side stereo (ch_assign=9) with LPC order 2 + Rice2 + escape residual (bits=8 and bits=0).
    let f_lpc = make_flac_frame(48_000, 16, 9, bs, |bw| {
        // side channel: LPC order 2
        bw.write_bits(0, 1);
        bw.write_bits(31 + 2, 6);
        bw.write_bits(0, 1);
        bw.write_signed(10, 17);
        bw.write_signed(12, 17);
        bw.write_bits(3, 4); // qlp precision = 4
        bw.write_signed(1, 5); // qlp shift = 1
        bw.write_signed(2, 4); // coeff 0
        bw.write_signed(0, 4); // coeff 1
        // Rice2 escape with bits=0 (all zero residuals)
        bw.write_bits(1, 2); // method 1 (5-bit rice param)
        bw.write_bits(0, 4); // partition order 0
        bw.write_bits(31, 5); // escape param
        bw.write_bits(0, 5); // 0 bits => zeros
        // right channel: CONSTANT 50
        bw.write_bits(0, 1);
        bw.write_bits(0, 6);
        bw.write_bits(0, 1);
        bw.write_signed(50, 16);
    });
    let dec_r = flac::decode(&wrap_flac(48_000, 2, 16, bs as u64, bs as u16, &f_lpc)).unwrap();
    assert_eq!(dec_r.samples_i32[0] - dec_r.samples_i32[1], 10);

    // 4. Mid-side stereo (ch_assign=10) with escape raw bits=8 and non-canonical 24-bit ingest.
    let f_ms = make_flac_frame(48_000, 24, 10, bs, |bw| {
        bw.write_bits(0, 1);
        bw.write_bits(8, 6); // FIXED order 0
        bw.write_bits(0, 1);
        bw.write_bits(0, 2); // Rice 4-bit
        bw.write_bits(0, 4);
        bw.write_bits(15, 4); // escape
        bw.write_bits(8, 5); // 8-bit signed residuals
        for _ in 0..bs {
            bw.write_signed(100, 8);
        }
        // side: CONSTANT 1 (25 bps)
        bw.write_bits(0, 1);
        bw.write_bits(0, 6);
        bw.write_bits(0, 1);
        bw.write_signed(1, 25);
    });
    let flac_ms = wrap_flac(48_000, 2, 24, bs as u64, bs as u16, &f_ms);
    let dec_ms = flac::decode(&flac_ms).unwrap();
    assert_eq!(dec_ms.samples_i32[0], 101);
    assert_eq!(dec_ms.samples_i32[1], 100);
    assert_eq!(
        flac::decode_canonical_stereo(&flac_ms).unwrap_err(),
        "BAD_FORMAT"
    );
    let ing_24 = ingest::ingest_bytes(&flac_ms, false).unwrap();
    assert_eq!(ing_24.source_bits, 24);
    assert_eq!(ing_24.channels, 2);

    // 5. Corruption rejections (CRC-8, CRC-16, bad magic, missing last block, bad block type).
    assert_eq!(flac::decode(b"NOPE").unwrap_err(), "BAD_FLAC");
    let mut bad_crc16 = flac_const.clone();
    *bad_crc16.last_mut().unwrap() ^= 1;
    assert_eq!(flac::decode(&bad_crc16).unwrap_err(), "BAD_FLAC");
    let mut bad_crc8 = flac_const.clone();
    bad_crc8[42 + 5] ^= 1;
    assert_eq!(flac::decode(&bad_crc8).unwrap_err(), "BAD_FLAC");
    let mut no_last = flac_const.clone();
    no_last[4] = 0x00;
    assert_eq!(flac::decode(&no_last).unwrap_err(), "BAD_FLAC");
    let mut bad_type = flac_const.clone();
    bad_type[4] = 0xFF;
    assert_eq!(flac::decode(&bad_type).unwrap_err(), "BAD_FLAC");
}

#[test]
fn ingest_preserves_canonical_and_normalizes_all_wav_and_channel_layouts() {
    let pcm = synth_stereo_48k(2048);
    let canon = build_wav(48_000, 2, 16, 1, &pcm, None);
    let res = ingest::ingest_bytes(&canon, false).unwrap();
    assert!(!res.converted);
    assert_eq!(res.channels, 2);
    assert_eq!(res.frames, 2048);
    assert_eq!(&res.wav[44..], pcm.as_slice());

    // 48 kHz canonical stereo forced to mono
    let forced = ingest::ingest_bytes(&canon, true).unwrap();
    assert!(forced.converted);
    assert_eq!(forced.channels, 1);

    // 8-bit unsigned WAV
    let u8_wav = build_wav(48_000, 1, 8, 1, &[128, 192, 64, 255], None);
    assert_eq!(ingest::ingest_bytes(&u8_wav, false).unwrap().frames, 4);

    // 16-bit 44.1 kHz WAV (polyphase fast path) & 44,101 Hz WAV (direct fallback path)
    let s16_44 = build_wav(44_100, 2, 16, 1, &vec![0u8; 441 * 4], None);
    assert_eq!(ingest::ingest_bytes(&s16_44, false).unwrap().frames, 480);
    let s16_prime = build_wav(44_101, 1, 16, 1, &vec![0u8; 441 * 2], None);
    assert_eq!(ingest::ingest_bytes(&s16_prime, false).unwrap().frames, 480);

    // 32-bit int WAV & 64-bit float WAV
    let s32_wav = build_wav(48_000, 1, 32, 1, &vec![0u8; 64 * 4], None);
    assert_eq!(ingest::ingest_bytes(&s32_wav, false).unwrap().frames, 64);
    let mut f64_data = Vec::new();
    for i in 0..32usize {
        let v = if i == 0 { f64::NAN } else { 0.25 };
        f64_data.extend_from_slice(&v.to_le_bytes());
    }
    let f64_wav = build_wav(48_000, 1, 64, 3, &f64_data, None);
    assert_eq!(ingest::ingest_bytes(&f64_wav, false).unwrap().frames, 32);

    // WAVE_FORMAT_EXTENSIBLE (PCM & IEEE float) + 4-channel downmix to stereo
    const SUB_PCM: [u8; 16] = [
        0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B,
        0x71,
    ];
    const SUB_FLOAT: [u8; 16] = [
        0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B,
        0x71,
    ];
    let ext_pcm = build_extensible_wav(48_000, 4, 16, &SUB_PCM, &vec![0u8; 64 * 8]);
    assert_eq!(ingest::ingest_bytes(&ext_pcm, false).unwrap().channels, 2);
    let ext_flt = build_extensible_wav(48_000, 1, 32, &SUB_FLOAT, &vec![0u8; 64 * 4]);
    assert_eq!(ingest::ingest_bytes(&ext_flt, false).unwrap().channels, 1);

    // 24-bit 44.1 kHz stereo WAV with odd metadata chunk -> preserved stereo 48 kHz PCM16
    let mut pcm24 = Vec::new();
    for i in 0..4410usize {
        let s = (((i * 997) % 10000) as i32 - 5000) << 8;
        let b = s.to_le_bytes();
        pcm24.extend_from_slice(&b[..3]);
        pcm24.extend_from_slice(&(-s).to_le_bytes()[..3]);
    }
    let wav24 = build_wav(44_100, 2, 24, 1, &pcm24, Some((b"JUNK", b"abc")));
    let norm = ingest::ingest_bytes(&wav24, false).unwrap();
    assert!(norm.converted);
    assert_eq!(norm.source_format, "wav");
    assert_eq!(norm.source_rate, 44_100);
    assert_eq!(norm.source_bits, 24);
    assert_eq!(norm.channels, 2);
    assert_eq!(norm.frames, 4800);

    let mono = ingest::ingest_bytes(&wav24, true).unwrap();
    assert_eq!(mono.channels, 1);
    assert_eq!(mono.frames, 4800);

    // 96 kHz mono 32-bit float WAV
    let mut f32_bytes = Vec::new();
    for i in 0..9600usize {
        let v = 0.5 * (2.0 * std::f32::consts::PI * 440.0 * (i as f32) / 96_000.0).sin();
        f32_bytes.extend_from_slice(&v.to_le_bytes());
    }
    let wav_f32 = build_wav(96_000, 1, 32, 3, &f32_bytes, None);
    let f32_norm = ingest::ingest_bytes(&wav_f32, false).unwrap();
    assert_eq!(f32_norm.channels, 1);
    assert_eq!(f32_norm.frames, 4800);

    // AIFF 44.1 kHz 16-bit stereo with nonzero SSND offset & odd chunk
    let aiff = build_aiff_16be_stereo(44_100, 2205);
    let aiff_norm = ingest::ingest_bytes(&aiff, false).unwrap();
    assert_eq!(aiff_norm.source_format, "aiff");
    assert_eq!(aiff_norm.channels, 2);
    assert_eq!(aiff_norm.frames, 2400);

    // Deterministic canonicalize_f32 + error checks
    let f32_interleaved: Vec<f32> = (0..4410 * 2)
        .map(|i| ((i % 200) as f32 - 100.0) / 200.0)
        .collect();
    let f32_res = ingest::canonicalize_f32(&f32_interleaved, 44_100, 2, false, "mp3").unwrap();
    assert_eq!(f32_res.channels, 2);
    assert_eq!(f32_res.frames, 4800);
    assert_eq!(
        ingest::canonicalize_f32(&[], 48_000, 2, false, "mp3").unwrap_err(),
        "PCM_LENGTH"
    );
    assert_eq!(
        ingest::canonicalize_f32(&[0.0], 4_000, 1, false, "mp3").unwrap_err(),
        "BAD_FORMAT"
    );
    // Bad WAV / AIFF
    let mut bad_ext = ext_pcm.clone();
    bad_ext[44] ^= 1;
    assert_eq!(
        ingest::ingest_bytes(&bad_ext, false).unwrap_err(),
        "BAD_FORMAT"
    );
    let bad_riff = build_wav(48_000, 2, 16, 9, &[0; 4], None);
    assert_eq!(
        ingest::ingest_bytes(&bad_riff, false).unwrap_err(),
        "BAD_FORMAT"
    );
    assert_eq!(
        ingest::ingest_bytes(&aiff[..aiff.len() - 4], false).unwrap_err(),
        "BAD_AIFF"
    );
}

#[test]
fn diff_classifies_all_kinds_and_leading_silence() {
    let base = synth_stereo_48k(24_000);
    let d_same = diff::analyze(&base, &base);
    assert_eq!(d_same.kind, DiffKind::Identical);
    assert_eq!(d_same.kind.as_str(), "identical");

    // 1-LSB flip
    let mut flipped = base.clone();
    flipped[1000] ^= 1;
    let d_flip = diff::analyze(&base, &flipped);
    assert_eq!(d_flip.kind, DiffKind::SampleEdit);
    assert_eq!(d_flip.kind.as_str(), "sample_edit");
    assert_eq!(d_flip.changed_samples, 1);

    // Head trim 480 frames (10 ms)
    let head_trim = base[480 * 4..].to_vec();
    let d_head = diff::analyze(&base, &head_trim);
    assert_eq!(d_head.kind, DiffKind::ExactTrimOrShift);
    assert_eq!(d_head.kind.as_str(), "exact_trim_or_shift");
    assert_eq!(d_head.best_lag_frames, 480);
    assert_eq!(d_head.frame_delta, -480);

    // Tail trim 1 frame
    let tail_trim = base[..base.len() - 4].to_vec();
    let d_tail = diff::analyze(&base, &tail_trim);
    assert_eq!(d_tail.kind, DiffKind::ExactTrimOrShift);
    assert_eq!(d_tail.best_lag_frames, 0);
    assert_eq!(d_tail.frame_delta, -1);

    // Uniform +0.5 dB gain
    let gain_factor = 10f64.powf(0.5 / 20.0);
    let mut gained = Vec::with_capacity(base.len());
    for c in base.chunks_exact(2) {
        let s = f64::from(i16::from_le_bytes([c[0], c[1]]));
        let out = (s * gain_factor).round().clamp(-32768.0, 32767.0) as i16;
        gained.extend_from_slice(&out.to_le_bytes());
    }
    let d_gain = diff::analyze(&base, &gained);
    assert_eq!(d_gain.kind, DiffKind::UniformGain);
    assert_eq!(d_gain.kind.as_str(), "uniform_gain");
    let est = d_gain.estimated_gain_db.unwrap();
    assert!((est - 0.5).abs() < 0.05, "expected ~+0.5 dB, got {est}");

    // Clipped +6.0 dB gain
    let g6 = 10f64.powf(6.0 / 20.0);
    let mut gained6 = Vec::with_capacity(base.len());
    for c in base.chunks_exact(2) {
        let s = f64::from(i16::from_le_bytes([c[0], c[1]]));
        let out = (s * g6).round().clamp(-32768.0, 32767.0) as i16;
        gained6.extend_from_slice(&out.to_le_bytes());
    }
    let d_gain6 = diff::analyze(&base, &gained6);
    assert_eq!(d_gain6.kind, DiffKind::UniformGain);
    assert!(d_gain6.clipped_samples > 0);
    assert!((d_gain6.estimated_gain_db.unwrap() - 6.0).abs() < 0.1);

    // Simulated lossy residual
    let mut noisy = Vec::with_capacity(base.len());
    for (i, c) in base.chunks_exact(2).enumerate() {
        let s = i32::from(i16::from_le_bytes([c[0], c[1]]));
        let noise = ((i.wrapping_mul(1103515245).wrapping_add(12345) >> 16) % 501) as i32 - 250;
        noisy.extend_from_slice(&((s + noise).clamp(-32768, 32767) as i16).to_le_bytes());
    }
    let d_lossy = diff::analyze(&base, &noisy);
    assert_eq!(d_lossy.kind, DiffKind::LossyOrProcessing);
    assert_eq!(d_lossy.kind.as_str(), "lossy_or_processing");
    assert!(d_lossy.correlation > 0.99);

    // Different audio (reversed polarity + leading silence + phase shift)
    let mut diff_audio = vec![0u8; 4000];
    diff_audio.extend(synth_stereo_48k(23_000).into_iter().map(|b| !b));
    let d_diff = diff::analyze(&base, &diff_audio);
    assert_eq!(d_diff.kind, DiffKind::DifferentAudio);
    assert_eq!(d_diff.kind.as_str(), "different_audio");

    // Empty / zero comparison
    assert_eq!(
        diff::analyze(&[], &[0u8; 64]).kind,
        DiffKind::DifferentAudio
    );
}

#[test]
fn flac_evidence_round_trips_and_rejects_corruption() {
    let mut raw_flac = Vec::new();
    raw_flac.extend_from_slice(b"fLaC");
    raw_flac.push(0x80);
    raw_flac.extend_from_slice(&[0x00, 0x00, 0x22]);
    raw_flac.extend_from_slice(&make_streaminfo(48_000, 2, 16, 0, 4096));
    raw_flac.extend_from_slice(&[0xFF, 0xF8, 0x00, 0x00]);

    let payload = b"STPF\x02sample-evidence-payload".to_vec();
    let embedded = flac::write_with_evidence(&raw_flac, &payload).unwrap();
    assert_eq!(flac::read_evidence(&embedded).unwrap(), Some(payload));

    let payload2 = b"STPF\x02replaced-payload".to_vec();
    let replaced = flac::write_with_evidence(&embedded, &payload2).unwrap();
    assert_eq!(flac::read_evidence(&replaced).unwrap(), Some(payload2));
    assert!(replaced.ends_with(&[0xFF, 0xF8, 0x00, 0x00]));

    assert_eq!(
        flac::write_with_evidence(&raw_flac, &[]).unwrap_err(),
        "BAD_EVIDENCE"
    );
    let mut bad = embedded.clone();
    let idx = bad.windows(4).position(|w| w == b"stpf").unwrap();
    bad[idx + 11] ^= 1;
    assert_eq!(flac::read_evidence(&bad).unwrap_err(), "BAD_EVIDENCE");

    // Multi-block evidence errors (total=0, mismatched header, duplicate idx, OOB idx).
    let make_app = |idx: u16, total: u16, total_len: u32, payload: &[u8], last: bool| {
        let len = 4 + 8 + payload.len();
        let mut b = vec![
            if last { 0x82 } else { 0x02 },
            (len >> 16) as u8,
            (len >> 8) as u8,
            len as u8,
        ];
        b.extend_from_slice(b"stpf");
        b.extend_from_slice(&idx.to_be_bytes());
        b.extend_from_slice(&total.to_be_bytes());
        b.extend_from_slice(&total_len.to_be_bytes());
        b.extend_from_slice(payload);
        b
    };
    let base_hdr = {
        let mut v = Vec::new();
        v.extend_from_slice(b"fLaC");
        v.push(0x00);
        v.extend_from_slice(&[0, 0, 34]);
        v.extend_from_slice(&make_streaminfo(48_000, 2, 16, 0, 4096));
        v
    };
    let mut t0 = base_hdr.clone();
    t0.extend_from_slice(&make_app(0, 0, 0, b"a", true));
    assert_eq!(flac::read_evidence(&t0).unwrap_err(), "BAD_EVIDENCE");
    let mut dup = base_hdr.clone();
    dup.extend_from_slice(&make_app(0, 2, 2, b"a", false));
    dup.extend_from_slice(&make_app(0, 2, 2, b"b", true));
    assert_eq!(flac::read_evidence(&dup).unwrap_err(), "DUPLICATE_CHUNK");
    let mut oob = base_hdr.clone();
    oob.extend_from_slice(&make_app(2, 1, 1, b"a", true));
    assert_eq!(flac::read_evidence(&oob).unwrap_err(), "BAD_EVIDENCE");
    let mut mm = base_hdr.clone();
    mm.extend_from_slice(&make_app(0, 2, 2, b"a", false));
    mm.extend_from_slice(&make_app(1, 2, 3, b"b", true));
    assert_eq!(flac::read_evidence(&mm).unwrap_err(), "BAD_EVIDENCE");
    let mut short_stpf = base_hdr.clone();
    short_stpf.extend_from_slice(&[0x82, 0, 0, 6]);
    short_stpf.extend_from_slice(b"stpf\0\0");
    assert_eq!(
        flac::read_evidence(&short_stpf).unwrap_err(),
        "BAD_EVIDENCE"
    );
}

#[test]
fn flac_and_ingest_error_branches_and_header_tables_fail_closed() {
    let si = make_streaminfo(48_000, 2, 16, 0, 16);
    // Streaminfo rejections
    let mut bad_si_len = b"fLaC".to_vec();
    bad_si_len.extend_from_slice(&[0x80, 0, 0, 10]);
    bad_si_len.extend_from_slice(&[0u8; 40]);
    assert_eq!(flac::read_evidence(&bad_si_len).unwrap_err(), "BAD_FLAC");

    let mut bad_bs = b"fLaC".to_vec();
    bad_bs.extend_from_slice(&[0x80, 0, 0, 34]);
    let mut si_small = si;
    si_small[0..2].copy_from_slice(&8u16.to_be_bytes());
    bad_bs.extend_from_slice(&si_small);
    bad_bs.extend_from_slice(&[0u8; 4]);
    assert_eq!(flac::read_evidence(&bad_bs).unwrap_err(), "BAD_FLAC");

    let mut bad_rate = b"fLaC".to_vec();
    bad_rate.extend_from_slice(&[0x80, 0, 0, 34]);
    bad_rate.extend_from_slice(&make_streaminfo(1_000, 2, 16, 0, 16));
    bad_rate.extend_from_slice(&[0u8; 4]);
    assert_eq!(flac::read_evidence(&bad_rate).unwrap_err(), "BAD_FORMAT");

    let mut dup_si = b"fLaC".to_vec();
    dup_si.extend_from_slice(&[0x00, 0, 0, 34]);
    dup_si.extend_from_slice(&si);
    dup_si.extend_from_slice(&[0x80, 0, 0, 34]);
    dup_si.extend_from_slice(&si);
    assert_eq!(flac::read_evidence(&dup_si).unwrap_err(), "BAD_FLAC");

    let mut first_pad = b"fLaC".to_vec();
    first_pad.extend_from_slice(&[0x81, 0, 0, 34]);
    first_pad.extend_from_slice(&si);
    first_pad.extend_from_slice(&[0u8; 4]);
    assert_eq!(flac::read_evidence(&first_pad).unwrap_err(), "BAD_FLAC");

    let mut many_blocks = b"fLaC".to_vec();
    many_blocks.extend_from_slice(&[0x00, 0, 0, 34]);
    many_blocks.extend_from_slice(&si);
    for _ in 0..256 {
        many_blocks.extend_from_slice(&[0x01, 0, 0, 0]);
    }
    assert_eq!(
        flac::read_evidence(&many_blocks).unwrap_err(),
        "CHUNK_LIMIT"
    );

    // Frame header tables: sr_code 1..=15, ss_code 0..=7, bs_code 1/2/6/7/8, multi-byte UTF-8.
    let build_hdr_frame = |bs_code: u64, sr_code: u64, ch: u64, ss_code: u64, utf8: &[u8]| {
        let mut bw = BitWriter::new();
        bw.write_bits(0x3FFE, 14);
        bw.write_bits(0, 1);
        bw.write_bits(0, 1);
        bw.write_bits(bs_code, 4);
        bw.write_bits(sr_code, 4);
        bw.write_bits(ch, 4);
        bw.write_bits(ss_code, 3);
        bw.write_bits(0, 1);
        for &b in utf8 {
            bw.write_bits(u64::from(b), 8);
        }
        if bs_code == 6 {
            bw.write_bits(15, 8);
        } else if bs_code == 7 {
            bw.write_bits(15, 16);
        }
        if sr_code == 12 {
            bw.write_bits(48, 8);
        } else if sr_code == 13 {
            bw.write_bits(48_000, 16);
        } else if sr_code == 14 {
            bw.write_bits(4_800, 16);
        }
        let c8 = flac_crc8(&bw.bytes);
        bw.write_bits(u64::from(c8), 8);
        bw.bytes
    };
    for sr in 1u64..=15 {
        let frame = build_hdr_frame(8, sr, 1, 4, &[0xC2, 0x80]); // UTF-8 128 + bs_code=8 (256)
        let f = wrap_flac(48_000, 2, 16, 0, 256, &frame);
        assert!(flac::decode(&f).is_err());
    }
    for ss in [0u64, 1, 2, 3, 5, 6, 7] {
        let frame = build_hdr_frame(1, 10, 1, ss, &[0]);
        let f = wrap_flac(48_000, 2, 16, 0, 192, &frame);
        assert!(flac::decode(&f).is_err());
    }
    // Bad UTF-8 continuation, bad channel assign, bad sync, empty audio, total_samples mismatch.
    let bad_utf = build_hdr_frame(1, 10, 1, 4, &[0xC2, 0x00]);
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 2, 16, 0, 192, &bad_utf)).unwrap_err(),
        "BAD_FLAC"
    );
    let bad_utf_lead = build_hdr_frame(1, 10, 1, 4, &[0xFF]);
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 2, 16, 0, 192, &bad_utf_lead)).unwrap_err(),
        "BAD_FLAC"
    );
    let bad_ch = build_hdr_frame(1, 10, 11, 4, &[0]);
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 2, 16, 0, 192, &bad_ch)).unwrap_err(),
        "BAD_FLAC"
    );
    let bad_sync = vec![0u8; 4];
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 2, 16, 0, 16, &bad_sync)).unwrap_err(),
        "BAD_FLAC"
    );
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 2, 16, 0, 16, &[])).unwrap_err(),
        "BAD_FLAC"
    );

    // Subframe / residual errors (coding_method=2, bad partition, wasted>=bps, bad sub_type, qlp_precision=16, negative shift).
    let sub_err = |write: &dyn Fn(&mut BitWriter)| {
        let fr = make_flac_frame(48_000, 16, 0, 16, |bw| write(bw));
        flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &fr))
    };
    assert!(
        sub_err(&|bw| {
            bw.write_bits(1, 1); // reserved nonzero
        })
        .is_err()
    );
    assert!(
        sub_err(&|bw| {
            bw.write_bits(0, 1);
            bw.write_bits(2, 6); // invalid sub_type
            bw.write_bits(0, 1);
        })
        .is_err()
    );
    assert!(
        sub_err(&|bw| {
            bw.write_bits(0, 1);
            bw.write_bits(0, 6);
            bw.write_bits(1, 1);
            bw.write_unary(16); // wasted >= bps
        })
        .is_err()
    );
    assert!(
        sub_err(&|bw| {
            bw.write_bits(0, 1);
            bw.write_bits(8, 6); // FIXED order 0
            bw.write_bits(0, 1);
            bw.write_bits(2, 2); // invalid coding method
        })
        .is_err()
    );
    assert!(
        sub_err(&|bw| {
            bw.write_bits(0, 1);
            bw.write_bits(8, 6);
            bw.write_bits(0, 1);
            bw.write_bits(0, 2);
            bw.write_bits(5, 4); // 32 partitions > 16 block_size
        })
        .is_err()
    );
    assert!(
        sub_err(&|bw| {
            bw.write_bits(0, 1);
            bw.write_bits(31 + 1, 6); // LPC order 1
            bw.write_bits(0, 1);
            bw.write_signed(0, 16);
            bw.write_bits(15, 4); // qlp_precision = 16 invalid
        })
        .is_err()
    );
    assert!(
        sub_err(&|bw| {
            bw.write_bits(0, 1);
            bw.write_bits(31 + 1, 6);
            bw.write_bits(0, 1);
            bw.write_signed(0, 16);
            bw.write_bits(3, 4);
            bw.write_signed(-1, 5); // negative shift
            bw.write_signed(0, 4);
            write_rice_residuals(bw, &[0; 15], false, 0);
        })
        .is_err()
    );
    // total_samples mismatch
    let valid_16 = make_flac_frame(48_000, 16, 0, 16, |bw| {
        bw.write_bits(0, 1);
        bw.write_bits(0, 6);
        bw.write_bits(0, 1);
        bw.write_signed(7, 16);
    });
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 1, 16, 32, 16, &valid_16)).unwrap_err(),
        "BAD_FLAC"
    );
    // Valid unknown total_samples == 0
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 1, 16, 0, 16, &valid_16))
            .unwrap()
            .frames,
        16
    );

    // WAV & AIFF ingest errors
    let bad_pad = build_wav(48_000, 1, 16, 1, &[0; 2], Some((b"JUNK", b"a")));
    let mut bad_pad2 = bad_pad.clone();
    let j = bad_pad2.windows(4).position(|w| w == b"JUNK").unwrap();
    bad_pad2[j + 9] = 1;
    assert_eq!(
        ingest::ingest_bytes(&bad_pad2, false).unwrap_err(),
        "BAD_PADDING"
    );
    let mut dup_fmt = build_wav(48_000, 1, 16, 1, &[0; 2], None);
    let fmt_chunk = dup_fmt[12..36].to_vec();
    dup_fmt.extend_from_slice(&fmt_chunk);
    let new_sz = (dup_fmt.len() - 8) as u32;
    dup_fmt[4..8].copy_from_slice(&new_sz.to_le_bytes());
    assert_eq!(
        ingest::ingest_bytes(&dup_fmt, false).unwrap_err(),
        "BAD_FORMAT"
    );
    let mut dup_data = build_wav(48_000, 1, 16, 1, &[0; 2], None);
    dup_data.extend_from_slice(b"data\x02\0\0\0\0\0");
    let d_sz = (dup_data.len() - 8) as u32;
    dup_data[4..8].copy_from_slice(&d_sz.to_le_bytes());
    assert_eq!(
        ingest::ingest_bytes(&dup_data, false).unwrap_err(),
        "BAD_DATA"
    );
    let mut dup_stpf = build_wav(48_000, 1, 16, 1, &[0; 2], Some((b"stpf", b"ab")));
    dup_stpf.extend_from_slice(b"stpf\x02\0\0\0cd");
    let s_sz = (dup_stpf.len() - 8) as u32;
    dup_stpf[4..8].copy_from_slice(&s_sz.to_le_bytes());
    assert_eq!(
        ingest::ingest_bytes(&dup_stpf, false).unwrap_err(),
        "DUPLICATE_CHUNK"
    );
    let empty_data = build_wav(48_000, 1, 16, 1, &[], None);
    assert_eq!(
        ingest::ingest_bytes(&empty_data, false).unwrap_err(),
        "PCM_LENGTH"
    );
    let bad_align = {
        let mut w = build_wav(48_000, 2, 16, 1, &[0; 4], None);
        w[32] = 2; // wrong block_align
        w
    };
    assert_eq!(
        ingest::ingest_bytes(&bad_align, false).unwrap_err(),
        "BAD_FORMAT"
    );
    let bad_rate_w = build_wav(1_000, 1, 16, 1, &[0; 2], None);
    assert_eq!(
        ingest::ingest_bytes(&bad_rate_w, false).unwrap_err(),
        "BAD_FORMAT"
    );
    let mut short_riff = build_wav(48_000, 1, 16, 1, &[0; 2], None);
    short_riff[4..8].copy_from_slice(&999u32.to_le_bytes());
    assert_eq!(
        ingest::ingest_bytes(&short_riff, false).unwrap_err(),
        "BAD_RIFF"
    );
    assert_eq!(
        ingest::canonicalize_f32(&[f32::NAN, 0.5, -2.0], 48_000, 1, true, "mp3")
            .unwrap()
            .frames,
        3
    );
    assert_eq!(
        ingest::canonicalize_f32(&[0.1], 48_000, 2, false, "mp3").unwrap_err(),
        "PCM_LENGTH"
    );
    // AIFF missing COMM / bad rate / bad bits
    let mut aiff_no_comm = b"FORM\x00\x00\x00\x14AIFFSSND\x00\x00\x00\x08\0\0\0\0\0\0\0\0".to_vec();
    let aiff_sz = (aiff_no_comm.len() - 8) as u32;
    aiff_no_comm[4..8].copy_from_slice(&aiff_sz.to_be_bytes());
    assert_eq!(
        ingest::ingest_bytes(&aiff_no_comm, false).unwrap_err(),
        "BAD_AIFF"
    );
    let bad_aiff = build_aiff_16be_stereo(1_000, 16);
    assert_eq!(
        ingest::ingest_bytes(&bad_aiff, false).unwrap_err(),
        "BAD_FORMAT"
    );

    // Additional FLAC coverage: 32-bit left-side (33-bit side => read_bits_u64 > 32),
    // partition_order=1 (p>0), part_len<order, LPC order>block_size, bad frame reserved bits,
    // mismatched frame rate/channels, total_samples > MAX_DECODED_FRAMES, read_unary EOF.
    let mut big_si = make_streaminfo(48_000, 2, 16, u64::MAX >> 28, 16);
    big_si[13] = (15 << 4) | 0x0F;
    let mut big_total = b"fLaC\x80\0\0\x22".to_vec();
    big_total.extend_from_slice(&big_si);
    big_total.extend_from_slice(&[0u8; 4]);
    assert_eq!(flac::decode(&big_total).unwrap_err(), "PCM_LENGTH");

    // 32-bit left-side stereo -> 33-bit side channel exercises read_bits_u64(count > 32)
    let f_32_ls = {
        let mut bw = BitWriter::new();
        bw.write_bits(0x3FFE, 14);
        bw.write_bits(0, 1);
        bw.write_bits(0, 1);
        bw.write_bits(6, 4); // bs=16
        bw.write_bits(10, 4); // 48k
        bw.write_bits(8, 4); // left-side
        bw.write_bits(7, 3); // 32 bps
        bw.write_bits(0, 1);
        bw.write_bits(0, 8);
        bw.write_bits(15, 8);
        let c8 = flac_crc8(&bw.bytes);
        bw.write_bits(u64::from(c8), 8);
        // left: CONSTANT 0 (32 bps)
        bw.write_bits(0, 1);
        bw.write_bits(0, 6);
        bw.write_bits(0, 1);
        bw.write_signed(0, 32);
        // side: CONSTANT 1 (33 bps -> hits read_bits_u64 > 32)
        bw.write_bits(0, 1);
        bw.write_bits(0, 6);
        bw.write_bits(0, 1);
        bw.write_signed(1, 33);
        bw.align_byte();
        let c16 = flac_crc16(&bw.bytes);
        bw.write_bits(u64::from(c16), 16);
        bw.bytes
    };
    let dec32 = flac::decode(&wrap_flac(48_000, 2, 32, 16, 16, &f_32_ls)).unwrap();
    assert_eq!(dec32.samples_i32[0], 0);
    assert_eq!(dec32.samples_i32[1], -1);

    // partition_order=1 (2 partitions of 8 frames, k=0)
    let f_p1 = make_flac_frame(48_000, 16, 0, 16, |bw| {
        bw.write_bits(0, 1);
        bw.write_bits(8, 6); // FIXED order 0
        bw.write_bits(0, 1);
        bw.write_bits(0, 2); // Rice 4-bit
        bw.write_bits(1, 4); // 2 partitions
        for _ in 0..2 {
            bw.write_bits(0, 4); // k=0
            for _ in 0..8 {
                bw.write_unary(0);
            }
        }
    });
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &f_p1))
            .unwrap()
            .frames,
        16
    );
    // part_len < predictor_order (4 partitions of 4, FIXED order 4 vs 8 partitions of 2)
    let f_bad_part = make_flac_frame(48_000, 16, 0, 16, |bw| {
        bw.write_bits(0, 1);
        bw.write_bits(12, 6); // FIXED order 4
        bw.write_bits(0, 1);
        for _ in 0..4 {
            bw.write_signed(0, 16);
        }
        bw.write_bits(0, 2);
        bw.write_bits(3, 4); // 8 partitions -> part_len=2 < 4
    });
    assert!(flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &f_bad_part)).is_err());

    // LPC order 17 > block_size 16
    let f_bad_lpc = make_flac_frame(48_000, 16, 0, 16, |bw| {
        bw.write_bits(0, 1);
        bw.write_bits(31 + 17, 6);
        bw.write_bits(0, 1);
    });
    assert!(flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &f_bad_lpc)).is_err());

    // Frame header reserved bit 15, reserved bit 31, mismatched sample_rate and channels
    let mut bad_rsv1 = BitWriter::new();
    bad_rsv1.write_bits(0x3FFE, 14);
    bad_rsv1.write_bits(1, 1);
    bad_rsv1.write_bits(0, 17);
    assert!(flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &bad_rsv1.bytes)).is_err());
    let mut bad_rsv2 = BitWriter::new();
    bad_rsv2.write_bits(0x3FFE, 14);
    bad_rsv2.write_bits(0, 1);
    bad_rsv2.write_bits(0, 1);
    bad_rsv2.write_bits(6, 4);
    bad_rsv2.write_bits(10, 4);
    bad_rsv2.write_bits(0, 4);
    bad_rsv2.write_bits(4, 3);
    bad_rsv2.write_bits(1, 1);
    assert!(flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &bad_rsv2.bytes)).is_err());
    let f_mm_rate = make_flac_frame(44_100, 16, 0, 16, |_| {});
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &f_mm_rate)).unwrap_err(),
        "BAD_FORMAT"
    );
    let f_mm_ch = make_flac_frame(48_000, 16, 1, 16, |_| {});
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &f_mm_ch)).unwrap_err(),
        "BAD_FORMAT"
    );
    // Truncated unary inside residual triggers read_unary EOF
    let f_trunc = make_flac_frame(48_000, 16, 0, 16, |bw| {
        bw.write_bits(0, 1);
        bw.write_bits(8, 6);
        bw.write_bits(0, 1);
        bw.write_bits(0, 2);
        bw.write_bits(0, 4);
        bw.write_bits(0, 4); // k=0, then 0 bytes -> EOF
    });
    assert!(flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &f_trunc)).is_err());
    // bs_code=7 (16-bit block_size) frame header
    let f_bs7 = make_flac_frame(48_000, 16, 0, 200, |bw| {
        bw.write_bits(0, 1);
        bw.write_bits(0, 6);
        bw.write_bits(0, 1);
        bw.write_signed(0, 16);
    });
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 1, 16, 200, 200, &f_bs7))
            .unwrap()
            .frames,
        200
    );

    // Additional ingest errors: short RIFF, short fmt, short extensible fmt, bad AIFF chunks
    let mut short_fmt =
        b"RIFF\0\0\0\0WAVEfmt \x08\0\0\0\x01\0\x01\0\x80\xBB\0\0data\0\0\0\0".to_vec();
    let sf_len = (short_fmt.len() - 8) as u32;
    short_fmt[4..8].copy_from_slice(&sf_len.to_le_bytes());
    assert_eq!(
        ingest::ingest_bytes(&short_fmt, false).unwrap_err(),
        "BAD_FORMAT"
    );
    let short_ext = {
        let mut b = b"RIFF\x24\0\0\0WAVEfmt \x10\0\0\0".to_vec();
        b.extend_from_slice(&[0xFE, 0xFF, 1, 0, 0x80, 0xBB, 0, 0, 0, 0, 0, 0, 2, 0, 16, 0]);
        b.extend_from_slice(b"data\x02\0\0\0\0\0");
        let n = (b.len() - 8) as u32;
        b[4..8].copy_from_slice(&n.to_le_bytes());
        b
    };
    assert_eq!(
        ingest::ingest_bytes(&short_ext, false).unwrap_err(),
        "BAD_FORMAT"
    );
    let bad_bits = build_wav(48_000, 1, 12, 1, &[0; 2], None);
    assert_eq!(
        ingest::ingest_bytes(&bad_bits, false).unwrap_err(),
        "BAD_FORMAT"
    );
    let aiff_dup = {
        let mut a = build_aiff_16be_stereo(48_000, 8);
        let comm_pos = a.windows(4).position(|w| w == b"COMM").unwrap();
        let comm = a[comm_pos..comm_pos + 26].to_vec();
        a.extend_from_slice(&comm);
        let n = (a.len() - 8) as u32;
        a[4..8].copy_from_slice(&n.to_be_bytes());
        a
    };
    assert_eq!(
        ingest::ingest_bytes(&aiff_dup, false).unwrap_err(),
        "BAD_AIFF"
    );
    let mut aiff_frac = build_aiff_16be_stereo(48_000, 8);
    let cp = aiff_frac.windows(4).position(|w| w == b"COMM").unwrap();
    aiff_frac[cp + 8 + 12] = 1; // fractional sample rate
    assert_eq!(
        ingest::ingest_bytes(&aiff_frac, false).unwrap_err(),
        "BAD_FORMAT"
    );
    let mut aiff_short_ssnd = build_aiff_16be_stereo(48_000, 8);
    let sp = aiff_short_ssnd
        .windows(4)
        .position(|w| w == b"SSND")
        .unwrap();
    aiff_short_ssnd[sp + 11] = 200; // ssnd offset out of bounds
    assert_eq!(
        ingest::ingest_bytes(&aiff_short_ssnd, false).unwrap_err(),
        "BAD_AIFF"
    );
    // AIFF duplicate SSND and truncated odd padding byte
    let mut aiff_dup_ssnd = build_aiff_16be_stereo(48_000, 8);
    let sp2 = aiff_dup_ssnd.windows(4).position(|w| w == b"SSND").unwrap();
    let ssnd_chunk = aiff_dup_ssnd[sp2..].to_vec();
    aiff_dup_ssnd.extend_from_slice(&ssnd_chunk);
    let n2 = (aiff_dup_ssnd.len() - 8) as u32;
    aiff_dup_ssnd[4..8].copy_from_slice(&n2.to_be_bytes());
    assert_eq!(
        ingest::ingest_bytes(&aiff_dup_ssnd, false).unwrap_err(),
        "BAD_AIFF"
    );
    let mut aiff_odd_eof = build_aiff_16be_stereo(48_000, 8);
    aiff_odd_eof.extend_from_slice(b"JUNK\x00\x00\x00\x01x");
    let n3 = (aiff_odd_eof.len() - 8) as u32;
    aiff_odd_eof[4..8].copy_from_slice(&n3.to_be_bytes());
    assert_eq!(
        ingest::ingest_bytes(&aiff_odd_eof, false).unwrap_err(),
        "BAD_AIFF"
    );
    // WAV > MAX_INGEST_CHUNKS -> CHUNK_LIMIT
    let mut many_wav = build_wav(48_000, 1, 16, 1, &[0; 2], None);
    for _ in 0..256 {
        many_wav.extend_from_slice(b"JUNK\0\0\0\0");
    }
    let mw_len = (many_wav.len() - 8) as u32;
    many_wav[4..8].copy_from_slice(&mw_len.to_le_bytes());
    assert_eq!(
        ingest::ingest_bytes(&many_wav, false).unwrap_err(),
        "CHUNK_LIMIT"
    );
    // FLAC bs_code=0 and sr_code=0
    let mut f_bs0 = BitWriter::new();
    f_bs0.write_bits(0x3FFE, 14);
    f_bs0.write_bits(0, 18);
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &f_bs0.bytes)).unwrap_err(),
        "BAD_FLAC"
    );
    let f_sr0 = {
        let mut bw = BitWriter::new();
        bw.write_bits(0x3FFE, 14);
        bw.write_bits(0, 1);
        bw.write_bits(0, 1);
        bw.write_bits(6, 4); // bs=16
        bw.write_bits(0, 4); // sr_code=0 => info.sample_rate
        bw.write_bits(0, 4); // mono
        bw.write_bits(4, 3); // 16-bit
        bw.write_bits(0, 1);
        bw.write_bits(0, 8);
        bw.write_bits(15, 8);
        let c8 = flac_crc8(&bw.bytes);
        bw.write_bits(u64::from(c8), 8);
        bw.write_bits(0, 1);
        bw.write_bits(0, 6);
        bw.write_bits(0, 1);
        bw.write_signed(1, 16);
        bw.align_byte();
        let c16 = flac_crc16(&bw.bytes);
        bw.write_bits(u64::from(c16), 16);
        bw.bytes
    };
    assert_eq!(
        flac::decode(&wrap_flac(48_000, 1, 16, 16, 16, &f_sr0))
            .unwrap()
            .frames,
        16
    );
    // diff.rs zero-energy expected & all-clipped actual
    let silent = vec![0u8; 256];
    let mut one_lsb = silent.clone();
    one_lsb[0] = 1;
    assert_eq!(diff::analyze(&silent, &one_lsb).correlation, 0.0);
    let exp_1k: Vec<u8> = (0..200).flat_map(|_| 1000i16.to_le_bytes()).collect();
    let act_clip: Vec<u8> = (0..200).flat_map(|_| 32767i16.to_le_bytes()).collect();
    assert!(diff::analyze(&exp_1k, &act_clip).clipped_samples > 0);
}
