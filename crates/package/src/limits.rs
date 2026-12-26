//! Byte budgets apply before allocating decoded records or copying field data.
pub const ZKPF_MAX: usize = 64 << 10;
pub const CONF_MAX: usize = 2 << 20;
pub const WAV: usize = 96 << 20;
pub const EVIDENCE: usize = 60 << 20;
pub const PROOF: usize = 20 << 20;
pub const RECORD: usize = 128 << 10;
pub const MONO: usize = stemproof_audio::pcm::MAX * 2;
pub const FIELDS: [usize; 5] = [RECORD, MONO, MONO, MONO, PROOF];
pub const CHUNKS: usize = 64;
pub const DEPTH: usize = 16;
pub const AGREEMENT: usize = 16384;
pub const PQ_KEY_BYTES: usize = 1312;
pub const PQ_SIG_BYTES: usize = 2420;
pub const PQ_MAX_KEYS: usize = 17;
pub const PQ_MAX_SIGS: usize = 17;
pub const PQKG_MAX: usize = 8 + PQ_MAX_KEYS * (32 + 32 + 1 + PQ_KEY_BYTES + 64 + PQ_SIG_BYTES);
pub const PQSG_MAX: usize = 8 + PQ_MAX_SIGS * (4 + PQ_SIG_BYTES);

/// A lexical budget, not a JSON validator. Serde subsequently checks syntax,
/// types and duplicate fields. Escaped quotes must not hide a nested array.
pub fn json(raw: &[u8], bytes: usize, separators: usize) -> Result<(), &'static str> {
    if raw.len() > bytes {
        return Err("LIMIT");
    }
    let (mut depth, mut count, mut quoted, mut escape) = (0usize, 0, false, false);
    for &byte in raw {
        if quoted {
            if escape {
                escape = false
            } else if byte == b'\\' {
                escape = true
            } else if byte == b'"' {
                quoted = false
            }
            continue;
        }
        match byte {
            b'"' => quoted = true,
            b'[' | b'{' => {
                depth += 1;
                if depth > DEPTH {
                    return Err("LIMIT");
                }
            }
            b']' | b'}' => depth = depth.saturating_sub(1),
            b',' | b':' => {
                count += 1;
                if count > separators {
                    return Err("LIMIT");
                }
            }
            _ => (),
        }
    }
    Ok(())
}
