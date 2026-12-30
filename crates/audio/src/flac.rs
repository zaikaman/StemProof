//! Bounded, pure-Rust RFC 9639 FLAC decoder and `APPLICATION` (`stpf`) block reader/writer.
//! `#![forbid(unsafe_code)]`, zero external dependencies, deterministic across native and WASM.

pub const APP_ID_STPF: [u8; 4] = *b"stpf";
pub const MAX_INPUT_BYTES: usize = 128 << 20;
pub const MAX_METADATA_BLOCKS: usize = 256;
pub const MAX_CHANNELS: usize = 8;
pub const MAX_SAMPLE_RATE: u32 = 192_000;
pub const MIN_SAMPLE_RATE: u32 = 8_000;
pub const MAX_DURATION_SECS: u64 = 120;
pub const MAX_DECODED_FRAMES: u64 = MAX_SAMPLE_RATE as u64 * MAX_DURATION_SECS;
/// RFC 9639 caps a metadata block payload at 2^24 - 1 bytes (16,777,215).
/// Reserve 4 bytes for the Application ID and 8 bytes for our chunk header.
const MAX_BLOCK_PAYLOAD: usize = (1 << 24) - 1;
const CHUNK_HEADER_LEN: usize = 8; // index:u16be || total:u16be || total_len:u32be
const MAX_CHUNK_DATA: usize = MAX_BLOCK_PAYLOAD - 4 - CHUNK_HEADER_LEN;
const MAX_EVIDENCE_BYTES: usize = 128 << 20;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct StreamInfo {
    pub min_block_size: u16,
    pub max_block_size: u16,
    pub sample_rate: u32,
    pub channels: u8,
    pub bits_per_sample: u8,
    pub total_samples: u64,
}

#[derive(Clone, Debug)]
pub struct DecodedFlac {
    pub info: StreamInfo,
    /// Interleaved samples normalized to `f64` in `[-1.0, 1.0]`, length = `frames * channels`.
    pub samples_i32: Vec<i32>,
    pub frames: usize,
    pub evidence: Option<Vec<u8>>,
}

struct BitReader<'a> {
    data: &'a [u8],
    byte_pos: usize,
    bit_buf: u64,
    bit_len: u8,
}

impl<'a> BitReader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self {
            data,
            byte_pos: 0,
            bit_buf: 0,
            bit_len: 0,
        }
    }

    fn refill(&mut self) {
        while self.bit_len <= 56 && self.byte_pos < self.data.len() {
            self.bit_buf = (self.bit_buf << 8) | u64::from(self.data[self.byte_pos]);
            self.byte_pos += 1;
            self.bit_len += 8;
        }
    }

    fn read_bits_u64(&mut self, count: u8) -> Result<u64, &'static str> {
        if count == 0 {
            return Ok(0);
        }
        if count > 64 {
            return Err("BAD_FLAC");
        }
        if count > 32 {
            let hi = self.read_bits_u32(count - 32)?;
            let lo = self.read_bits_u32(32)?;
            return Ok((u64::from(hi) << 32) | u64::from(lo));
        }
        Ok(u64::from(self.read_bits_u32(count)?))
    }

    fn read_bits_u32(&mut self, count: u8) -> Result<u32, &'static str> {
        if count == 0 {
            return Ok(0);
        }
        if count > 32 {
            return Err("BAD_FLAC");
        }
        if self.bit_len < count {
            self.refill();
        }
        if self.bit_len < count {
            return Err("BAD_FLAC");
        }
        self.bit_len -= count;
        let mask = if count == 32 {
            u32::MAX
        } else {
            (1u32 << count) - 1
        };
        Ok(((self.bit_buf >> self.bit_len) as u32) & mask)
    }

    fn read_bits_i64(&mut self, count: u8) -> Result<i64, &'static str> {
        if count == 0 || count > 64 {
            return Err("BAD_FLAC");
        }
        let raw = self.read_bits_u64(count)?;
        let shift = 64 - count;
        Ok(((raw << shift) as i64) >> shift)
    }

    fn read_unary(&mut self) -> Result<u32, &'static str> {
        let mut zeros = 0u32;
        loop {
            if self.bit_len == 0 {
                self.refill();
                if self.bit_len == 0 {
                    return Err("BAD_FLAC");
                }
            }
            let avail = self.bit_len;
            let top = if avail == 64 {
                self.bit_buf
            } else {
                self.bit_buf & ((1u64 << avail) - 1)
            };
            let leading = top.leading_zeros() - (64 - u32::from(avail));
            if leading < u32::from(avail) {
                self.bit_len -= (leading + 1) as u8;
                return zeros.checked_add(leading).ok_or("BAD_FLAC");
            }
            zeros = zeros.checked_add(u32::from(avail)).ok_or("BAD_FLAC")?;
            if zeros > (1 << 24) {
                return Err("BAD_FLAC");
            }
            self.bit_len = 0;
        }
    }

    fn align_to_byte(&mut self) {
        let rem = self.bit_len % 8;
        self.bit_len -= rem;
    }

    fn byte_offset(&self) -> usize {
        self.byte_pos - usize::from(self.bit_len / 8)
    }

    fn read_aligned_u16(&mut self) -> Result<u16, &'static str> {
        let off = self.byte_offset();
        let bytes = self.data.get(off..off + 2).ok_or("BAD_FLAC")?;
        self.byte_pos = off + 2;
        self.bit_len = 0;
        self.bit_buf = 0;
        Ok(u16::from_be_bytes([bytes[0], bytes[1]]))
    }

    fn read_utf8_u64(&mut self) -> Result<u64, &'static str> {
        let first = self.read_bits_u32(8)? as u8;
        if first & 0x80 == 0 {
            return Ok(u64::from(first));
        }
        let ones = first.leading_ones() as usize;
        if !(2..=7).contains(&ones) {
            return Err("BAD_FLAC");
        }
        let mut val = u64::from(first & (0xFFu8 >> ones));
        for _ in 1..ones {
            let b = self.read_bits_u32(8)? as u8;
            if b & 0xC0 != 0x80 {
                return Err("BAD_FLAC");
            }
            val = (val << 6) | u64::from(b & 0x3F);
        }
        Ok(val)
    }
}

fn crc8(bytes: &[u8]) -> u8 {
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

fn crc16(bytes: &[u8]) -> u16 {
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

fn parse_streaminfo(data: &[u8]) -> Result<StreamInfo, &'static str> {
    if data.len() != 34 {
        return Err("BAD_FLAC");
    }
    let min_block_size = u16::from_be_bytes([data[0], data[1]]);
    let max_block_size = u16::from_be_bytes([data[2], data[3]]);
    if min_block_size < 16 || max_block_size < min_block_size {
        return Err("BAD_FLAC");
    }
    let sample_rate =
        (u32::from(data[10]) << 12) | (u32::from(data[11]) << 4) | (u32::from(data[12]) >> 4);
    let channels = ((data[12] >> 1) & 0x07) + 1;
    let bits_per_sample = (((data[12] & 0x01) << 4) | (data[13] >> 4)) + 1;
    let total_samples = (u64::from(data[13] & 0x0F) << 32)
        | u64::from(u32::from_be_bytes([data[14], data[15], data[16], data[17]]));
    if !(MIN_SAMPLE_RATE..=MAX_SAMPLE_RATE).contains(&sample_rate)
        || !(1..=MAX_CHANNELS as u8).contains(&channels)
        || !(4..=32).contains(&bits_per_sample)
    {
        return Err("BAD_FORMAT");
    }
    if total_samples > MAX_DECODED_FRAMES {
        return Err("PCM_LENGTH");
    }
    Ok(StreamInfo {
        min_block_size,
        max_block_size,
        sample_rate,
        channels,
        bits_per_sample,
        total_samples,
    })
}

struct MetadataWalk<'a> {
    info: StreamInfo,
    evidence: Option<Vec<u8>>,
    audio_offset: usize,
    last_block_header_offset: usize,
    _marker: core::marker::PhantomData<&'a ()>,
}

fn collect_evidence_blocks(
    chunks: &[(u16, u16, u32, &[u8])],
) -> Result<Option<Vec<u8>>, &'static str> {
    if chunks.is_empty() {
        return Ok(None);
    }
    let total = chunks[0].1;
    let total_len = chunks[0].2 as usize;
    if total == 0 || usize::from(total) != chunks.len() || total_len > MAX_EVIDENCE_BYTES {
        return Err("BAD_EVIDENCE");
    }
    let mut ordered: Vec<Option<&[u8]>> = vec![None; usize::from(total)];
    for &(idx, blk_total, blk_total_len, payload) in chunks {
        if blk_total != total || blk_total_len as usize != total_len {
            return Err("BAD_EVIDENCE");
        }
        let slot = ordered.get_mut(usize::from(idx)).ok_or("BAD_EVIDENCE")?;
        if slot.replace(payload).is_some() {
            return Err("DUPLICATE_CHUNK");
        }
    }
    let mut out = Vec::with_capacity(total_len);
    for part in ordered {
        out.extend_from_slice(part.ok_or("BAD_EVIDENCE")?);
    }
    if out.len() != total_len {
        return Err("BAD_EVIDENCE");
    }
    Ok(Some(out))
}

fn walk_metadata(bytes: &[u8]) -> Result<MetadataWalk<'_>, &'static str> {
    if bytes.len() > MAX_INPUT_BYTES {
        return Err("LIMIT");
    }
    if bytes.len() < 42 || &bytes[..4] != b"fLaC" {
        return Err("BAD_FLAC");
    }
    let mut pos = 4usize;
    let mut info: Option<StreamInfo> = None;
    let mut last_block_header_offset = 0usize;
    let mut evidence_chunks: Vec<(u16, u16, u32, &[u8])> = Vec::new();
    let mut saw_last = false;
    for block_idx in 0..MAX_METADATA_BLOCKS {
        let header = bytes.get(pos..pos + 4).ok_or("BAD_FLAC")?;
        let is_last = (header[0] & 0x80) != 0;
        let block_type = header[0] & 0x7F;
        let length =
            (usize::from(header[1]) << 16) | (usize::from(header[2]) << 8) | usize::from(header[3]);
        if block_type == 127 {
            return Err("BAD_FLAC");
        }
        last_block_header_offset = pos;
        let body_start = pos + 4;
        let body_end = body_start.checked_add(length).ok_or("BAD_FLAC")?;
        let body = bytes.get(body_start..body_end).ok_or("BAD_FLAC")?;
        if block_idx == 0 {
            if block_type != 0 {
                return Err("BAD_FLAC");
            }
            info = Some(parse_streaminfo(body)?);
        } else if block_type == 0 {
            return Err("BAD_FLAC");
        } else if block_type == 2 && body.len() >= 4 && body[..4] == APP_ID_STPF {
            if body.len() < 4 + CHUNK_HEADER_LEN {
                return Err("BAD_EVIDENCE");
            }
            let idx = u16::from_be_bytes([body[4], body[5]]);
            let total = u16::from_be_bytes([body[6], body[7]]);
            let total_len = u32::from_be_bytes([body[8], body[9], body[10], body[11]]);
            evidence_chunks.push((idx, total, total_len, &body[4 + CHUNK_HEADER_LEN..]));
        }
        pos = body_end;
        if is_last {
            saw_last = true;
            break;
        }
    }
    if !saw_last {
        return Err("CHUNK_LIMIT");
    }
    let evidence = collect_evidence_blocks(&evidence_chunks)?;
    Ok(MetadataWalk {
        info: info.ok_or("BAD_FLAC")?,
        evidence,
        audio_offset: pos,
        last_block_header_offset,
        _marker: core::marker::PhantomData,
    })
}

/// Extract embedded `APPLICATION` (`stpf`) evidence without decoding audio frames.
pub fn read_evidence(bytes: &[u8]) -> Result<Option<Vec<u8>>, &'static str> {
    Ok(walk_metadata(bytes)?.evidence)
}

/// Embed (or replace) `stpf` evidence in a FLAC container without re-encoding audio frames.
pub fn write_with_evidence(flac: &[u8], evidence: &[u8]) -> Result<Vec<u8>, &'static str> {
    if evidence.len() > MAX_EVIDENCE_BYTES {
        return Err("BAD_EVIDENCE");
    }
    let walk = walk_metadata(flac)?;
    let _ = walk.last_block_header_offset;
    let total_chunks = if evidence.is_empty() {
        return Err("BAD_EVIDENCE");
    } else {
        evidence.len().div_ceil(MAX_CHUNK_DATA)
    };
    if total_chunks > usize::from(u16::MAX) {
        return Err("BAD_EVIDENCE");
    }
    let total_len_u32 = u32::try_from(evidence.len()).map_err(|_| "BAD_EVIDENCE")?;
    let mut out =
        Vec::with_capacity(flac.len() + evidence.len() + total_chunks * (4 + 4 + CHUNK_HEADER_LEN));
    out.extend_from_slice(b"fLaC");
    // Copy every non-stpf metadata block verbatim, tracking the last header so we can clear/set the flag.
    let mut pos = 4usize;
    let mut last_header_pos = 0usize;
    loop {
        let header = &flac[pos..pos + 4];
        let is_last = (header[0] & 0x80) != 0;
        let block_type = header[0] & 0x7F;
        let length =
            (usize::from(header[1]) << 16) | (usize::from(header[2]) << 8) | usize::from(header[3]);
        let body = &flac[pos + 4..pos + 4 + length];
        let is_stpf = block_type == 2 && body.len() >= 4 && body[..4] == APP_ID_STPF;
        if !is_stpf {
            last_header_pos = out.len();
            out.push(block_type);
            out.extend_from_slice(&header[1..4]);
            out.extend_from_slice(body);
        }
        pos += 4 + length;
        if is_last {
            break;
        }
    }
    // Append new stpf APPLICATION block(s) immediately before audio frames.
    out[last_header_pos] &= 0x7F;
    for (idx, chunk) in evidence.chunks(MAX_CHUNK_DATA).enumerate() {
        let is_last_block = idx + 1 == total_chunks;
        let payload_len = 4 + CHUNK_HEADER_LEN + chunk.len();
        out.push(if is_last_block { 0x82 } else { 0x02 });
        out.push((payload_len >> 16) as u8);
        out.push((payload_len >> 8) as u8);
        out.push(payload_len as u8);
        out.extend_from_slice(&APP_ID_STPF);
        out.extend_from_slice(&(idx as u16).to_be_bytes());
        out.extend_from_slice(&(total_chunks as u16).to_be_bytes());
        out.extend_from_slice(&total_len_u32.to_be_bytes());
        out.extend_from_slice(chunk);
    }
    out.extend_from_slice(&flac[walk.audio_offset..]);
    Ok(out)
}

fn decode_residuals(
    br: &mut BitReader<'_>,
    block_size: usize,
    predictor_order: usize,
    out: &mut [i32],
) -> Result<(), &'static str> {
    let coding_method = br.read_bits_u32(2)?;
    let (param_bits, escape_param) = match coding_method {
        0 => (4u8, 15u32),
        1 => (5u8, 31u32),
        _ => return Err("BAD_FLAC"),
    };
    let partition_order = br.read_bits_u32(4)?;
    let partitions = 1usize << partition_order;
    if !block_size.is_multiple_of(partitions) {
        return Err("BAD_FLAC");
    }
    let part_len = block_size / partitions;
    if part_len < predictor_order {
        return Err("BAD_FLAC");
    }
    let mut write_pos = predictor_order;
    for p in 0..partitions {
        let count = if p == 0 {
            part_len - predictor_order
        } else {
            part_len
        };
        let rice_param = br.read_bits_u32(param_bits)?;
        if rice_param == escape_param {
            let bits = br.read_bits_u32(5)? as u8;
            if bits == 0 {
                for slot in &mut out[write_pos..write_pos + count] {
                    *slot = 0;
                }
            } else {
                for slot in &mut out[write_pos..write_pos + count] {
                    let v = br.read_bits_i64(bits)?;
                    *slot = i32::try_from(v).map_err(|_| "BAD_FLAC")?;
                }
            }
        } else {
            let k = rice_param as u8;
            for slot in &mut out[write_pos..write_pos + count] {
                let q = br.read_unary()?;
                let r = br.read_bits_u32(k)?;
                let folded = (u64::from(q) << k) | u64::from(r);
                let val = if (folded & 1) == 0 {
                    (folded >> 1) as i64
                } else {
                    !((folded >> 1) as i64)
                };
                *slot = i32::try_from(val).map_err(|_| "BAD_FLAC")?;
            }
        }
        write_pos += count;
    }
    Ok(())
}

fn decode_subframe(
    br: &mut BitReader<'_>,
    block_size: usize,
    bps: u8,
    out: &mut [i32],
) -> Result<(), &'static str> {
    if br.read_bits_u32(1)? != 0 {
        return Err("BAD_FLAC");
    }
    let sub_type = br.read_bits_u32(6)?;
    let wasted_flag = br.read_bits_u32(1)?;
    let mut wasted = 0u8;
    if wasted_flag == 1 {
        wasted = u8::try_from(br.read_unary()? + 1).map_err(|_| "BAD_FLAC")?;
        if wasted >= bps {
            return Err("BAD_FLAC");
        }
    }
    let eff_bps = bps - wasted;
    if eff_bps == 0 || eff_bps > 33 {
        return Err("BAD_FLAC");
    }
    if sub_type == 0 {
        // CONSTANT
        let v = i32::try_from(br.read_bits_i64(eff_bps)?).map_err(|_| "BAD_FLAC")?;
        out[..block_size].fill(v);
    } else if sub_type == 1 {
        // VERBATIM
        for slot in &mut out[..block_size] {
            *slot = i32::try_from(br.read_bits_i64(eff_bps)?).map_err(|_| "BAD_FLAC")?;
        }
    } else if (8..=12).contains(&sub_type) {
        // FIXED
        let order = (sub_type - 8) as usize;
        if order > block_size {
            return Err("BAD_FLAC");
        }
        for slot in &mut out[..order] {
            *slot = i32::try_from(br.read_bits_i64(eff_bps)?).map_err(|_| "BAD_FLAC")?;
        }
        decode_residuals(br, block_size, order, out)?;
        for i in order..block_size {
            let pred = match order {
                0 => 0i64,
                1 => i64::from(out[i - 1]),
                2 => 2 * i64::from(out[i - 1]) - i64::from(out[i - 2]),
                3 => 3 * i64::from(out[i - 1]) - 3 * i64::from(out[i - 2]) + i64::from(out[i - 3]),
                4 => {
                    4 * i64::from(out[i - 1]) - 6 * i64::from(out[i - 2])
                        + 4 * i64::from(out[i - 3])
                        - i64::from(out[i - 4])
                }
                _ => return Err("BAD_FLAC"),
            };
            let v = pred + i64::from(out[i]);
            out[i] = i32::try_from(v).map_err(|_| "BAD_FLAC")?;
        }
    } else if (32..=63).contains(&sub_type) {
        // LPC
        let order = (sub_type - 31) as usize;
        if order > block_size {
            return Err("BAD_FLAC");
        }
        for slot in &mut out[..order] {
            *slot = i32::try_from(br.read_bits_i64(eff_bps)?).map_err(|_| "BAD_FLAC")?;
        }
        let qlp_precision = br.read_bits_u32(4)? as u8 + 1;
        if qlp_precision == 16 {
            return Err("BAD_FLAC");
        }
        let qlp_shift = br.read_bits_i64(5)?;
        let mut coeffs = [0i64; 32];
        for c in &mut coeffs[..order] {
            *c = br.read_bits_i64(qlp_precision)?;
        }
        decode_residuals(br, block_size, order, out)?;
        for i in order..block_size {
            let mut sum = 0i64;
            for (j, &c) in coeffs[..order].iter().enumerate() {
                sum += c * i64::from(out[i - 1 - j]);
            }
            let pred = if qlp_shift >= 0 {
                sum >> qlp_shift
            } else {
                // RFC 9639 forbids negative shift in compliant streams; reject cleanly.
                return Err("BAD_FLAC");
            };
            let v = pred + i64::from(out[i]);
            out[i] = i32::try_from(v).map_err(|_| "BAD_FLAC")?;
        }
    } else {
        return Err("BAD_FLAC");
    }
    if wasted > 0 {
        for s in &mut out[..block_size] {
            *s = s.wrapping_shl(u32::from(wasted));
        }
    }
    Ok(())
}

/// Decode a complete RFC 9639 FLAC stream to interleaved signed `i32` samples (scaled at
/// `info.bits_per_sample`) plus any embedded `stpf` evidence payload.
pub fn decode(bytes: &[u8]) -> Result<DecodedFlac, &'static str> {
    let walk = walk_metadata(bytes)?;
    let info = walk.info;
    let stream = &bytes[walk.audio_offset..];
    if stream.is_empty() {
        return Err("BAD_FLAC");
    }
    let ch = usize::from(info.channels);
    let max_samples = MAX_DECODED_FRAMES
        .checked_mul(ch as u64)
        .ok_or("PCM_LENGTH")?;
    let mut br = BitReader::new(stream);
    let mut interleaved = if info.total_samples > 0 {
        Vec::with_capacity(
            (info.total_samples as usize)
                .saturating_mul(ch)
                .min(4 << 20),
        )
    } else {
        Vec::new()
    };
    let mut scratch: Vec<Vec<i32>> = vec![Vec::new(); ch];
    let mut total_frames = 0usize;

    while br.byte_offset() < stream.len() {
        let frame_start = br.byte_offset();
        let sync = br.read_bits_u32(14)?;
        if sync != 0x3FFE {
            return Err("BAD_FLAC");
        }
        if br.read_bits_u32(1)? != 0 {
            return Err("BAD_FLAC");
        }
        let _blocking = br.read_bits_u32(1)?;
        let bs_code = br.read_bits_u32(4)?;
        let sr_code = br.read_bits_u32(4)?;
        let ch_assign = br.read_bits_u32(4)?;
        let ss_code = br.read_bits_u32(3)?;
        if br.read_bits_u32(1)? != 0 {
            return Err("BAD_FLAC");
        }
        let _frame_or_sample = br.read_utf8_u64()?;
        let block_size = match bs_code {
            1 => 192usize,
            2..=5 => 576usize << (bs_code - 2),
            6 => br.read_bits_u32(8)? as usize + 1,
            7 => br.read_bits_u32(16)? as usize + 1,
            8..=15 => 256usize << (bs_code - 8),
            _ => return Err("BAD_FLAC"),
        };
        let sample_rate = match sr_code {
            0 => info.sample_rate,
            1 => 88_200,
            2 => 176_400,
            3 => 192_000,
            4 => 8_000,
            5 => 16_000,
            6 => 22_050,
            7 => 24_000,
            8 => 32_000,
            9 => 44_100,
            10 => 48_000,
            11 => 96_000,
            12 => br.read_bits_u32(8)? * 1000,
            13 => br.read_bits_u32(16)?,
            14 => br.read_bits_u32(16)? * 10,
            _ => return Err("BAD_FLAC"),
        };
        let frame_bps = match ss_code {
            0 => info.bits_per_sample,
            1 => 8,
            2 => 12,
            4 => 16,
            5 => 20,
            6 => 24,
            7 => 32,
            _ => return Err("BAD_FLAC"),
        };
        let header_end = br.byte_offset();
        let expected_crc8 = br.read_bits_u32(8)? as u8;
        if crc8(&stream[frame_start..header_end]) != expected_crc8 {
            return Err("BAD_FLAC");
        }
        if sample_rate != info.sample_rate || frame_bps != info.bits_per_sample {
            return Err("BAD_FORMAT");
        }
        let expected_ch = match ch_assign {
            0..=7 => (ch_assign + 1) as usize,
            8..=10 => 2,
            _ => return Err("BAD_FLAC"),
        };
        if expected_ch != ch {
            return Err("BAD_FORMAT");
        }
        total_frames = total_frames.checked_add(block_size).ok_or("PCM_LENGTH")?;
        if total_frames as u64 > MAX_DECODED_FRAMES {
            return Err("PCM_LENGTH");
        }
        for buf in &mut scratch {
            if buf.len() < block_size {
                buf.resize(block_size, 0);
            }
        }
        for (c, buf) in scratch.iter_mut().enumerate() {
            let extra_bit = matches!((ch_assign, c), (8, 1) | (9, 0) | (10, 1));
            let sub_bps = frame_bps + u8::from(extra_bit);
            decode_subframe(&mut br, block_size, sub_bps, buf)?;
        }
        br.align_to_byte();
        let crc_start = br.byte_offset();
        let expected_crc16 = br.read_aligned_u16()?;
        if crc16(&stream[frame_start..crc_start]) != expected_crc16 {
            return Err("BAD_FLAC");
        }
        match ch_assign {
            8 => {
                // left-side
                let (left_slice, right_slice) = scratch.split_at_mut(1);
                for i in 0..block_size {
                    let l = left_slice[0][i];
                    let side = right_slice[0][i];
                    right_slice[0][i] = l.wrapping_sub(side);
                }
            }
            9 => {
                // right-side
                let (left_slice, right_slice) = scratch.split_at_mut(1);
                for i in 0..block_size {
                    let side = left_slice[0][i];
                    let r = right_slice[0][i];
                    left_slice[0][i] = r.wrapping_add(side);
                }
            }
            10 => {
                // mid-side
                let (left_slice, right_slice) = scratch.split_at_mut(1);
                for i in 0..block_size {
                    let mut mid = i64::from(left_slice[0][i]);
                    let side = i64::from(right_slice[0][i]);
                    mid = (mid << 1) | (side & 1);
                    left_slice[0][i] = ((mid + side) >> 1) as i32;
                    right_slice[0][i] = ((mid - side) >> 1) as i32;
                }
            }
            _ => {}
        }
        if (interleaved.len() + block_size * ch) as u64 > max_samples {
            return Err("PCM_LENGTH");
        }
        for i in 0..block_size {
            for buf in &scratch {
                interleaved.push(buf[i]);
            }
        }
    }

    if total_frames == 0 {
        return Err("BAD_FLAC");
    }
    if info.total_samples > 0 && total_frames as u64 != info.total_samples {
        return Err("BAD_FLAC");
    }
    Ok(DecodedFlac {
        info,
        samples_i32: interleaved,
        frames: total_frames,
        evidence: walk.evidence,
    })
}

/// Convenience helper: decode a FLAC stream and return canonical 48 kHz 16-bit LE PCM bytes
/// plus any embedded `stpf` evidence payload. Fails closed if rate/channels/bits differ from
/// canonical stereo 48 kHz (used by exact verification).
pub fn decode_canonical_stereo(bytes: &[u8]) -> Result<(Vec<u8>, Option<Vec<u8>>), &'static str> {
    let decoded = decode(bytes)?;
    if decoded.info.sample_rate != 48_000
        || decoded.info.channels != 2
        || decoded.info.bits_per_sample != 16
    {
        return Err("BAD_FORMAT");
    }
    if decoded.frames > crate::pcm::MAX {
        return Err("PCM_LENGTH");
    }
    let mut pcm = Vec::with_capacity(decoded.frames * 4);
    for s in decoded.samples_i32 {
        let sample = i16::try_from(s).map_err(|_| "BAD_FLAC")?;
        pcm.extend_from_slice(&sample.to_le_bytes());
    }
    Ok((pcm, decoded.evidence))
}
