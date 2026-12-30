//! Pure-Rust canonical ingest: decodes WAV (PCM 8/16/24/32, IEEE float 32/64, extensible),
//! FLAC (RFC 9639), and uncompressed AIFF/AIFC, then deterministically converts to canonical
//! 48 kHz signed 16-bit little-endian PCM WAV preserving mono/stereo channels (or downmixing
//! to mono when requested). Zero external dependencies; bit-identical across native and WASM.

use crate::{flac, pcm};

pub const TARGET_RATE: u32 = 48_000;
const MIN_RATE: u32 = 8_000;
const MAX_RATE: u32 = 192_000;
const MAX_CHANNELS: usize = 8;
const MAX_INGEST_BYTES: usize = 128 << 20;
const MAX_INGEST_CHUNKS: usize = 256;
const MAX_INPUT_FRAMES: u64 = MAX_RATE as u64 * 120;

const KSDATAFORMAT_SUBTYPE_PCM: [u8; 16] = [
    0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71,
];
const KSDATAFORMAT_SUBTYPE_IEEE_FLOAT: [u8; 16] = [
    0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x10, 0x00, 0x80, 0x00, 0x00, 0xAA, 0x00, 0x38, 0x9B, 0x71,
];

#[derive(Clone, Debug)]
pub struct CanonicalAudio {
    pub wav: Vec<u8>,
    pub pcm_offset: usize,
    pub channels: u8,
    pub frames: u32,
    pub digest: [u8; 32],
    pub converted: bool,
    pub source_format: &'static str,
    pub source_rate: u32,
    pub source_channels: u8,
    pub source_bits: u8,
    pub evidence: Option<Vec<u8>>,
}

struct Decoded {
    samples: Vec<f64>,
    sample_rate: u32,
    channels: usize,
    bits: u8,
    format: &'static str,
    /// Present when input was already exact signed 16-bit LE PCM at 48 kHz.
    exact_i16_48k: Option<Vec<u8>>,
    evidence: Option<Vec<u8>>,
}

fn write_canonical_wav(pcm_bytes: &[u8], channels: u8) -> Result<Vec<u8>, &'static str> {
    let ch = u16::from(channels);
    match channels {
        1 => {
            pcm::mono(pcm_bytes, TARGET_RATE, 1)?;
        }
        2 => {
            pcm::stereo(pcm_bytes)?;
        }
        _ => return Err("CHANNELS"),
    }
    let data_len = u32::try_from(pcm_bytes.len()).map_err(|_| "LIMIT")?;
    let mut out = Vec::with_capacity(44 + pcm_bytes.len());
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36u32 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&ch.to_le_bytes());
    out.extend_from_slice(&TARGET_RATE.to_le_bytes());
    out.extend_from_slice(&(TARGET_RATE * u32::from(ch) * 2).to_le_bytes());
    out.extend_from_slice(&(ch * 2).to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    out.extend_from_slice(pcm_bytes);
    Ok(out)
}

fn digest_for(pcm_bytes: &[u8], channels: u8) -> Result<([u8; 32], u32), &'static str> {
    match channels {
        1 => {
            let p = pcm::mono(pcm_bytes, TARGET_RATE, 1)?;
            Ok((p.digest(), p.frames()))
        }
        2 => {
            let p = pcm::stereo(pcm_bytes)?;
            Ok((p.digest(), p.frames()))
        }
        _ => Err("CHANNELS"),
    }
}

fn decode_wav(bytes: &[u8]) -> Result<Decoded, &'static str> {
    if bytes.len() < 12 || &bytes[..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("BAD_RIFF");
    }
    let riff_size = u32::from_le_bytes(bytes[4..8].try_into().unwrap()) as usize;
    if riff_size.checked_add(8) != Some(bytes.len()) {
        return Err("BAD_RIFF");
    }
    let mut rest = &bytes[12..];
    let mut fmt_payload: Option<&[u8]> = None;
    let mut data_payload: Option<&[u8]> = None;
    let mut evidence: Option<Vec<u8>> = None;

    for _ in 0..MAX_INGEST_CHUNKS {
        if rest.is_empty() {
            break;
        }
        let (hdr, body) = rest.split_at_checked(8).ok_or("SHORT_CHUNK")?;
        let n = u32::from_le_bytes(hdr[4..].try_into().unwrap()) as usize;
        let (payload, tail) = body.split_at_checked(n).ok_or("SHORT_CHUNK")?;
        rest = if n % 2 == 1 {
            tail.strip_prefix(&[0]).ok_or("BAD_PADDING")?
        } else {
            tail
        };
        match &hdr[..4] {
            b"fmt " => {
                if fmt_payload.replace(payload).is_some() {
                    return Err("BAD_FORMAT");
                }
            }
            b"data" => {
                if data_payload.replace(payload).is_some() {
                    return Err("BAD_DATA");
                }
            }
            b"stpf" => {
                if evidence.replace(payload.to_vec()).is_some() {
                    return Err("DUPLICATE_CHUNK");
                }
            }
            _ => {}
        }
    }
    if !rest.is_empty() {
        return Err("CHUNK_LIMIT");
    }
    let fmt = fmt_payload.ok_or("BAD_FORMAT")?;
    let data = data_payload.ok_or("MISSING_DATA")?;
    if fmt.len() < 16 {
        return Err("BAD_FORMAT");
    }
    let mut audio_format = u16::from_le_bytes([fmt[0], fmt[1]]);
    let channels = usize::from(u16::from_le_bytes([fmt[2], fmt[3]]));
    let sample_rate = u32::from_le_bytes([fmt[4], fmt[5], fmt[6], fmt[7]]);
    let _byte_rate = u32::from_le_bytes([fmt[8], fmt[9], fmt[10], fmt[11]]);
    let block_align = usize::from(u16::from_le_bytes([fmt[12], fmt[13]]));
    let bits = u16::from_le_bytes([fmt[14], fmt[15]]);
    if audio_format == 0xFFFE {
        if fmt.len() < 40 {
            return Err("BAD_FORMAT");
        }
        let sub = &fmt[24..40];
        if sub == KSDATAFORMAT_SUBTYPE_PCM {
            audio_format = 1;
        } else if sub == KSDATAFORMAT_SUBTYPE_IEEE_FLOAT {
            audio_format = 3;
        } else {
            return Err("BAD_FORMAT");
        }
    }
    if !(MIN_RATE..=MAX_RATE).contains(&sample_rate) || !(1..=MAX_CHANNELS).contains(&channels) {
        return Err("BAD_FORMAT");
    }
    let bytes_per_sample = usize::from(bits / 8);
    if !bits.is_multiple_of(8)
        || bytes_per_sample == 0
        || block_align != channels * bytes_per_sample
    {
        return Err("BAD_FORMAT");
    }
    if data.is_empty() || !data.len().is_multiple_of(block_align) {
        return Err("PCM_LENGTH");
    }
    let frames = data.len() / block_align;
    if frames as u64 > MAX_INPUT_FRAMES {
        return Err("PCM_LENGTH");
    }
    if audio_format == 1 && bits == 16 && sample_rate == TARGET_RATE && (1..=2).contains(&channels)
    {
        return Ok(Decoded {
            samples: Vec::new(),
            sample_rate,
            channels,
            bits: 16,
            format: "wav",
            exact_i16_48k: Some(data.to_vec()),
            evidence,
        });
    }
    let total_samples = frames * channels;
    let mut samples = Vec::with_capacity(total_samples);
    match (audio_format, bits) {
        (1, 8) => {
            for &b in data {
                samples.push((f64::from(b) - 128.0) / 128.0);
            }
        }
        (1, 16) => {
            for chunk in data.chunks_exact(2) {
                samples.push(f64::from(i16::from_le_bytes([chunk[0], chunk[1]])) / 32_768.0);
            }
        }
        (1, 24) => {
            for chunk in data.chunks_exact(3) {
                let raw = i32::from_le_bytes([0, chunk[0], chunk[1], chunk[2]]) >> 8;
                samples.push(f64::from(raw) / 8_388_608.0);
            }
        }
        (1, 32) => {
            for chunk in data.chunks_exact(4) {
                let raw = i32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                samples.push(f64::from(raw) / 2_147_483_648.0);
            }
        }
        (3, 32) => {
            for chunk in data.chunks_exact(4) {
                let raw = f32::from_le_bytes([chunk[0], chunk[1], chunk[2], chunk[3]]);
                let val = if raw.is_finite() { f64::from(raw) } else { 0.0 };
                samples.push(val.clamp(-1.0, 1.0));
            }
        }
        (3, 64) => {
            for chunk in data.chunks_exact(8) {
                let raw = f64::from_le_bytes(chunk.try_into().unwrap());
                let val = if raw.is_finite() { raw } else { 0.0 };
                samples.push(val.clamp(-1.0, 1.0));
            }
        }
        _ => return Err("BAD_FORMAT"),
    }
    Ok(Decoded {
        samples,
        sample_rate,
        channels,
        bits: bits as u8,
        format: "wav",
        exact_i16_48k: None,
        evidence,
    })
}

fn decode_aiff(bytes: &[u8]) -> Result<Decoded, &'static str> {
    if bytes.len() < 12 || &bytes[..4] != b"FORM" || &bytes[8..12] != b"AIFF" {
        return Err("BAD_AIFF");
    }
    let form_size = u32::from_be_bytes(bytes[4..8].try_into().unwrap()) as usize;
    if form_size.checked_add(8) != Some(bytes.len()) {
        return Err("BAD_AIFF");
    }
    let mut pos = 12usize;
    let mut comm: Option<&[u8]> = None;
    let mut ssnd: Option<&[u8]> = None;
    for _ in 0..MAX_INGEST_CHUNKS {
        if pos == bytes.len() {
            break;
        }
        let hdr = bytes.get(pos..pos + 8).ok_or("BAD_AIFF")?;
        let n = u32::from_be_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]) as usize;
        let body_start = pos + 8;
        let body_end = body_start.checked_add(n).ok_or("BAD_AIFF")?;
        let body = bytes.get(body_start..body_end).ok_or("BAD_AIFF")?;
        match &hdr[..4] {
            b"COMM" => {
                if comm.replace(body).is_some() || body.len() < 18 {
                    return Err("BAD_AIFF");
                }
            }
            b"SSND" => {
                if ssnd.replace(body).is_some() || body.len() < 8 {
                    return Err("BAD_AIFF");
                }
            }
            _ => {}
        }
        pos = body_end + (n & 1);
        if pos > bytes.len() {
            return Err("BAD_AIFF");
        }
    }
    let comm = comm.ok_or("BAD_AIFF")?;
    let ssnd = ssnd.ok_or("BAD_AIFF")?;
    let channels = usize::from(u16::from_be_bytes([comm[0], comm[1]]));
    let frames = u32::from_be_bytes([comm[2], comm[3], comm[4], comm[5]]) as usize;
    let bits = u16::from_be_bytes([comm[6], comm[7]]);
    let exp = i32::from(u16::from_be_bytes([comm[8], comm[9]])) - 16383 - 63;
    let mantissa = u64::from_be_bytes(comm[10..18].try_into().unwrap());
    let rate_f64 = (mantissa as f64) * 2f64.powi(exp);
    if !rate_f64.is_finite() || rate_f64.fract() != 0.0 {
        return Err("BAD_FORMAT");
    }
    let sample_rate = rate_f64 as u32;
    if !matches!(bits, 8 | 16 | 24 | 32)
        || !(1..=MAX_CHANNELS).contains(&channels)
        || frames == 0
        || !(MIN_RATE..=MAX_RATE).contains(&sample_rate)
        || frames as u64 > MAX_INPUT_FRAMES
    {
        return Err("BAD_FORMAT");
    }
    let width = usize::from(bits / 8);
    let offset = u32::from_be_bytes([ssnd[0], ssnd[1], ssnd[2], ssnd[3]]) as usize;
    let pcm_start = 8usize.checked_add(offset).ok_or("BAD_AIFF")?;
    let pcm_len = frames
        .checked_mul(channels)
        .and_then(|n| n.checked_mul(width))
        .ok_or("BAD_AIFF")?;
    let pcm_data = ssnd
        .get(pcm_start..pcm_start.checked_add(pcm_len).ok_or("BAD_AIFF")?)
        .ok_or("BAD_AIFF")?;
    let scale = 2f64.powi(i32::from(bits) - 1);
    let mut samples = Vec::with_capacity(frames * channels);
    for chunk in pcm_data.chunks_exact(width) {
        let mut val = i64::from(chunk[0] as i8);
        for &b in &chunk[1..] {
            val = (val << 8) | i64::from(b);
        }
        samples.push((val as f64) / scale);
    }
    Ok(Decoded {
        samples,
        sample_rate,
        channels,
        bits: bits as u8,
        format: "aiff",
        exact_i16_48k: None,
        evidence: None,
    })
}

fn decode_flac_input(bytes: &[u8]) -> Result<Decoded, &'static str> {
    let flac = flac::decode(bytes)?;
    let bps = flac.info.bits_per_sample;
    let scale = 2f64.powi(i32::from(bps) - 1);
    let channels = usize::from(flac.info.channels);
    if flac.info.sample_rate == TARGET_RATE && bps == 16 && (1..=2).contains(&channels) {
        let mut pcm_bytes = Vec::with_capacity(flac.samples_i32.len() * 2);
        for s in flac.samples_i32 {
            let v = i16::try_from(s).map_err(|_| "BAD_FLAC")?;
            pcm_bytes.extend_from_slice(&v.to_le_bytes());
        }
        return Ok(Decoded {
            samples: Vec::new(),
            sample_rate: TARGET_RATE,
            channels,
            bits: 16,
            format: "flac",
            exact_i16_48k: Some(pcm_bytes),
            evidence: flac.evidence,
        });
    }
    let samples = flac
        .samples_i32
        .into_iter()
        .map(|s| (f64::from(s) / scale).clamp(-1.0, 1.0))
        .collect();
    Ok(Decoded {
        samples,
        sample_rate: flac.info.sample_rate,
        channels,
        bits: bps,
        format: "flac",
        exact_i16_48k: None,
        evidence: flac.evidence,
    })
}

fn remix_channels(samples: &[f64], src_ch: usize, dst_ch: usize) -> Vec<f64> {
    if src_ch == dst_ch {
        return samples.to_vec();
    }
    let frames = samples.len() / src_ch;
    let mut out = Vec::with_capacity(frames * dst_ch);
    if dst_ch == 1 {
        let inv = 1.0 / (src_ch as f64);
        for frame in samples.chunks_exact(src_ch) {
            let sum: f64 = frame.iter().sum();
            out.push(sum * inv);
        }
    } else if dst_ch == 2 {
        // Deterministic downmix: distribute odd channels evenly, L/R pairs directly.
        let inv = 2.0 / (src_ch as f64);
        for frame in samples.chunks_exact(src_ch) {
            let mut l = frame[0];
            let mut r = frame[1];
            for (idx, &s) in frame[2..].iter().enumerate() {
                if idx % 2 == 0 {
                    l += s * core::f64::consts::FRAC_1_SQRT_2;
                } else {
                    r += s * core::f64::consts::FRAC_1_SQRT_2;
                }
            }
            out.push((l * inv).clamp(-1.0, 1.0));
            out.push((r * inv).clamp(-1.0, 1.0));
        }
    }
    out
}

fn gcd(mut a: u32, mut b: u32) -> u32 {
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a
}

fn sinc_tap(x: f64, cutoff: f64, inv_half_width: f64) -> f64 {
    let u = x * inv_half_width;
    if !(-1.0..=1.0).contains(&u) {
        return 0.0;
    }
    let pi = core::f64::consts::PI;
    let z = pi * x * cutoff;
    let sinc = if z.abs() < 1e-12 {
        cutoff
    } else {
        z.sin() / (pi * x)
    };
    let phase = pi * (u + 1.0);
    let win = 0.42 - 0.5 * phase.cos() + 0.08 * (2.0 * phase).cos();
    sinc * win
}

/// Deterministic Blackman-windowed sinc resampler (16 zero crossings per side).
/// Uses a polyphase kernel table for common ratios (`dst / gcd(src, dst) <= 1024`)
/// and pure IEEE-754 `f64` math so native CLI and WASM produce identical samples.
fn resample_sinc(
    samples: &[f64],
    channels: usize,
    src_rate: u32,
    dst_rate: u32,
) -> Result<Vec<f64>, &'static str> {
    let in_frames = samples.len() / channels;
    if in_frames == 0 {
        return Err("PCM_LENGTH");
    }
    if src_rate == dst_rate {
        if in_frames > pcm::MAX {
            return Err("PCM_LENGTH");
        }
        return Ok(samples.to_vec());
    }
    let out_frames_u64 = ((in_frames as u64)
        .checked_mul(u64::from(dst_rate))
        .ok_or("PCM_LENGTH")?
        + u64::from(src_rate) / 2)
        / u64::from(src_rate);
    if out_frames_u64 == 0 || out_frames_u64 > pcm::MAX as u64 {
        return Err("PCM_LENGTH");
    }
    let out_frames = out_frames_u64 as usize;
    let cutoff = (f64::from(dst_rate) / f64::from(src_rate)).min(1.0);
    let radius = (16.0 / cutoff).ceil() as isize;
    let taps = (radius * 2 + 1) as usize;
    let inv_half_width = 1.0 / (radius as f64);
    let g = gcd(src_rate, dst_rate);
    let period = (dst_rate / g) as usize;
    let step = u64::from(src_rate / g);

    // Precompute normalized phase rows when rational period is compact (e.g. 160 for 44.1k->48k).
    let table: Option<Vec<f64>> = if period <= 1024 {
        let mut t = vec![0.0f64; period * taps];
        let inv_p = 1.0 / (period as f64);
        for r in 0..period {
            let frac = (r as f64) * inv_p;
            let row = &mut t[r * taps..(r + 1) * taps];
            let mut wsum = 0.0f64;
            for (i, slot) in row.iter_mut().enumerate() {
                let w = sinc_tap((i as isize - radius) as f64 - frac, cutoff, inv_half_width);
                *slot = w;
                wsum += w;
            }
            if wsum.abs() > 1e-12 {
                let inv = 1.0 / wsum;
                for slot in row.iter_mut() {
                    *slot *= inv;
                }
            }
        }
        Some(t)
    } else {
        None
    };

    let mut out = vec![0.0f64; out_frames * channels];
    let p_u64 = period as u64;
    if let Some(ref tbl) = table {
        let in_i = in_frames as isize;
        for n in 0..out_frames {
            let num = (n as u64) * step;
            let center_idx = (num / p_u64) as isize;
            let r = (num % p_u64) as usize;
            let row = &tbl[r * taps..(r + 1) * taps];
            let base = n * channels;
            let lo = center_idx - radius;
            let hi = center_idx + radius;
            if lo >= 0 && hi < in_i {
                let mut src = (lo as usize) * channels;
                for &w in row {
                    for c in 0..channels {
                        out[base + c] += samples[src + c] * w;
                    }
                    src += channels;
                }
            } else {
                for (i, &w) in row.iter().enumerate() {
                    let k = lo + i as isize;
                    if k >= 0 && k < in_i {
                        let src = (k as usize) * channels;
                        for c in 0..channels {
                            out[base + c] += samples[src + c] * w;
                        }
                    }
                }
            }
        }
    } else {
        let ratio = f64::from(src_rate) / f64::from(dst_rate);
        for n in 0..out_frames {
            let center = (n as f64) * ratio;
            let center_idx = center.floor() as isize;
            let base = n * channels;
            let mut wsum = 0.0f64;
            for k in (center_idx - radius)..=(center_idx + radius) {
                let w = sinc_tap((k as f64) - center, cutoff, inv_half_width);
                wsum += w;
                if k >= 0 && (k as usize) < in_frames {
                    let src = (k as usize) * channels;
                    for c in 0..channels {
                        out[base + c] += samples[src + c] * w;
                    }
                }
            }
            if wsum.abs() > 1e-12 {
                let inv = 1.0 / wsum;
                for c in 0..channels {
                    out[base + c] *= inv;
                }
            }
        }
    }
    Ok(out)
}

fn quantize_i16(samples: &[f64]) -> Vec<u8> {
    let mut out = Vec::with_capacity(samples.len() * 2);
    for &s in samples {
        let v = (s * 32_768.0).round().clamp(-32_768.0, 32_767.0) as i16;
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

fn finalize(
    decoded: Decoded,
    force_mono: bool,
    raw_was_canonical: bool,
) -> Result<CanonicalAudio, &'static str> {
    let target_ch: u8 = if force_mono || decoded.channels == 1 {
        1
    } else {
        2
    };
    let target_ch_usize = usize::from(target_ch);

    if let Some(ref exact_pcm) = decoded.exact_i16_48k
        && decoded.channels == target_ch_usize
    {
        let (digest, frames) = digest_for(exact_pcm, target_ch)?;
        let wav = write_canonical_wav(exact_pcm, target_ch)?;
        return Ok(CanonicalAudio {
            wav,
            pcm_offset: 44,
            channels: target_ch,
            frames,
            digest,
            converted: !raw_was_canonical,
            source_format: decoded.format,
            source_rate: decoded.sample_rate,
            source_channels: decoded.channels as u8,
            source_bits: decoded.bits,
            evidence: decoded.evidence,
        });
    }

    // If input was exact 48 kHz i16 stereo and caller requested mono, convert cleanly via f64.
    let samples = if let Some(exact_pcm) = decoded.exact_i16_48k {
        exact_pcm
            .chunks_exact(2)
            .map(|c| f64::from(i16::from_le_bytes([c[0], c[1]])) / 32_768.0)
            .collect()
    } else {
        decoded.samples
    };

    let remixed = remix_channels(&samples, decoded.channels, target_ch_usize);
    let resampled = resample_sinc(&remixed, target_ch_usize, decoded.sample_rate, TARGET_RATE)?;
    let pcm_bytes = quantize_i16(&resampled);
    let (digest, frames) = digest_for(&pcm_bytes, target_ch)?;
    let wav = write_canonical_wav(&pcm_bytes, target_ch)?;
    Ok(CanonicalAudio {
        wav,
        pcm_offset: 44,
        channels: target_ch,
        frames,
        digest,
        converted: true,
        source_format: decoded.format,
        source_rate: decoded.sample_rate,
        source_channels: decoded.channels as u8,
        source_bits: decoded.bits,
        evidence: decoded.evidence,
    })
}

/// Detect whether `bytes` is already an exact canonical 48 kHz 16-bit LE mono/stereo WAV.
fn is_canonical_wav(bytes: &[u8]) -> bool {
    bytes.len() >= 44
        && &bytes[..4] == b"RIFF"
        && &bytes[8..12] == b"WAVE"
        && &bytes[12..16] == b"fmt "
        && u32::from_le_bytes(bytes[16..20].try_into().unwrap()) == 16
        && u16::from_le_bytes([bytes[20], bytes[21]]) == 1
        && matches!(u16::from_le_bytes([bytes[22], bytes[23]]), 1 | 2)
        && u32::from_le_bytes(bytes[24..28].try_into().unwrap()) == TARGET_RATE
        && u16::from_le_bytes([bytes[34], bytes[35]]) == 16
}

/// Ingest raw WAV, FLAC, or uncompressed AIFF bytes into canonical 48 kHz PCM16 WAV.
pub fn ingest_bytes(bytes: &[u8], force_mono: bool) -> Result<CanonicalAudio, &'static str> {
    if bytes.is_empty() {
        return Err("PCM_LENGTH");
    }
    if bytes.len() > MAX_INGEST_BYTES {
        return Err("LIMIT");
    }
    if bytes.len() >= 4 && &bytes[..4] == b"fLaC" {
        let decoded = decode_flac_input(bytes)?;
        return finalize(decoded, force_mono, false);
    }
    if bytes.len() >= 12 && &bytes[..4] == b"FORM" && &bytes[8..12] == b"AIFF" {
        let decoded = decode_aiff(bytes)?;
        return finalize(decoded, force_mono, false);
    }
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        let was_canon = is_canonical_wav(bytes);
        let decoded = decode_wav(bytes)?;
        return finalize(decoded, force_mono, was_canon);
    }
    Err("UNSUPPORTED_FORMAT")
}

/// Canonicalize externally decoded interleaved `f32` PCM samples (e.g. MP3/Opus/AAC from
/// Web Audio `decodeAudioData` or CLI `ffmpeg`) with the exact same deterministic Rust
/// channel mixer, windowed-sinc resampler, and PCM16 quantizer.
pub fn canonicalize_f32(
    interleaved: &[f32],
    sample_rate: u32,
    channels: u16,
    force_mono: bool,
    source_format: &'static str,
) -> Result<CanonicalAudio, &'static str> {
    let ch = usize::from(channels);
    if !(MIN_RATE..=MAX_RATE).contains(&sample_rate) || !(1..=MAX_CHANNELS).contains(&ch) {
        return Err("BAD_FORMAT");
    }
    if interleaved.is_empty() || !interleaved.len().is_multiple_of(ch) {
        return Err("PCM_LENGTH");
    }
    let frames = interleaved.len() / ch;
    if frames as u64 > MAX_INPUT_FRAMES {
        return Err("PCM_LENGTH");
    }
    let samples = interleaved
        .iter()
        .map(|&s| {
            if s.is_finite() {
                f64::from(s).clamp(-1.0, 1.0)
            } else {
                0.0
            }
        })
        .collect();
    finalize(
        Decoded {
            samples,
            sample_rate,
            channels: ch,
            bits: 32,
            format: source_format,
            exact_i16_48k: None,
            evidence: None,
        },
        force_mono,
        false,
    )
}
