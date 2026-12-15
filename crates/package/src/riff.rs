use stemproof_audio::pcm::{mono, stereo};
const STEREO: &[u8] = b"\x01\0\x02\0\x80\xbb\0\0\0\xee\x02\0\x04\0\x10\0";
const MONO: &[u8] = b"\x01\0\x01\0\x80\xbb\0\0\0\x77\x01\0\x02\0\x10\0";
type Chunks<'a> = (&'a [u8], Option<&'a [u8]>);
pub fn read(b: &[u8]) -> Result<Chunks<'_>, &'static str> {
    parse(b, STEREO)
}
pub(crate) fn source(b: &[u8]) -> Result<&[u8], &'static str> {
    Ok(parse(b, MONO)?.0)
}
fn parse<'a>(b: &'a [u8], format: &[u8]) -> Result<Chunks<'a>, &'static str> {
    if b.len() < 12
        || b.len() > crate::limits::WAV
        || &b[..4] != b"RIFF"
        || b[4..8] != ((b.len() - 8) as u32).to_le_bytes()
        || &b[8..12] != b"WAVE"
    {
        return Err("BAD_RIFF");
    }
    let mut rest = &b[12..];
    let (mut fmt, mut data, mut evidence) = (false, None, None);
    for _ in 0..crate::limits::CHUNKS {
        if rest.is_empty() {
            break;
        }
        let (header, body) = rest.split_at_checked(8).ok_or("SHORT_CHUNK")?;
        let n = u32::from_le_bytes(header[4..].try_into().unwrap()) as usize;
        let (payload, tail) = body.split_at_checked(n).ok_or("SHORT_CHUNK")?;
        rest = if n % 2 == 1 {
            tail.strip_prefix(&[0]).ok_or("BAD_PADDING")?
        } else {
            tail
        };
        match &header[..4] {
            b"fmt " => {
                if fmt || payload != format {
                    return Err("BAD_FORMAT");
                }
                fmt = true
            }
            b"data" => {
                if !fmt || data.replace(payload).is_some() {
                    return Err("BAD_DATA");
                }
            }
            b"stpf" => {
                if evidence.is_some() {
                    return Err("DUPLICATE_CHUNK");
                }
                if format == MONO || n > crate::limits::EVIDENCE || data.is_none() {
                    return Err("BAD_EVIDENCE");
                }
                evidence = Some(payload);
            }
            _ => (),
        }
    }
    if !rest.is_empty() {
        return Err("CHUNK_LIMIT");
    }
    let pcm = data.ok_or("MISSING_DATA")?;
    if format == STEREO {
        stereo(pcm)?;
    } else {
        mono(pcm, 48000, 1)?;
    }
    Ok((pcm, evidence))
}
pub fn write(pcm: &[u8], evidence: Option<&[u8]>) -> Result<Vec<u8>, &'static str> {
    stereo(pcm)?;
    if evidence.is_some_and(|e| e.len() > crate::limits::EVIDENCE) {
        return Err("BAD_EVIDENCE");
    }
    let size = 44 + pcm.len() + evidence.map_or(0, |e| 8 + e.len() + e.len() % 2);
    if size > crate::limits::WAV {
        return Err("LIMIT");
    }
    let mut out = Vec::with_capacity(size);
    out.extend_from_slice(b"RIFF\0\0\0\0WAVE");
    let mut chunk = |id: &[u8], payload: &[u8]| {
        out.extend_from_slice(id);
        out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
        out.extend_from_slice(payload);
        if payload.len() % 2 == 1 {
            out.push(0)
        }
    };
    chunk(b"fmt ", STEREO);
    chunk(b"data", pcm);
    if let Some(e) = evidence {
        chunk(b"stpf", e)
    }
    let n = (out.len() - 8) as u32;
    out[4..8].copy_from_slice(&n.to_le_bytes());
    Ok(out)
}
