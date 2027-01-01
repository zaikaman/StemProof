use crate::audibility::{Signal, rounded};
use crate::{pcm::Pcm, recipe::Recipe};

pub struct Mix {
    pub pcm: Vec<u8>,
    pub signals: [Signal; 3],
    pub clipped: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MixMismatch {
    Recipe(&'static str),
    Sample(usize, usize),
}

struct ActiveTrack<'a> {
    start: u32,
    end: u32,
    from: u32,
    gain: i64,
    bytes: &'a [u8],
}

impl<'a> ActiveTrack<'a> {
    #[inline(always)]
    fn sample_product(&self, frame: u32) -> Option<i64> {
        if frame < self.start || frame >= self.end {
            return None;
        }
        let j = (frame - self.start + self.from) as usize * 2;
        let sample = i16::from_le_bytes([self.bytes[j], self.bytes[j + 1]]);
        Some(i64::from(sample) * self.gain)
    }
}

pub fn render(sources: [Pcm<'_, 1>; 3], r: &Recipe) -> Result<Vec<u8>, &'static str> {
    Ok(analyze(sources, r)?.pcm)
}

/// Stream a frame subrange `[from, to)` of a v1 recipe without allocating full stereo PCM.
pub fn stream_range(
    sources: [Pcm<'_, 1>; 3],
    r: &Recipe,
    from: u32,
    to: u32,
    mut emit: impl FnMut([i16; 2]) -> Result<(), &'static str>,
) -> Result<(), &'static str> {
    r.validate(sources.map(Pcm::frames))?;
    if from > to || to > r.frames {
        return Err("CLIP_RANGE");
    }
    let active: [Option<ActiveTrack<'_>>; 3] = core::array::from_fn(|i| {
        let t = r.tracks[i];
        if t.mute {
            None
        } else {
            Some(ActiveTrack {
                start: t.start,
                end: t.start + (t.to - t.from),
                from: t.from,
                gain: i64::from(t.gain),
                bytes: sources[i].bytes(),
            })
        }
    });
    for frame in from..to {
        let mut sum = 0i64;
        for track in active.iter().flatten() {
            if let Some(product) = track.sample_product(frame) {
                sum += product;
            }
        }
        let sample = rounded(sum).clamp(-32768, 32767) as i16;
        emit([sample, sample])?;
    }
    Ok(())
}

pub fn analyze(sources: [Pcm<'_, 1>; 3], r: &Recipe) -> Result<Mix, &'static str> {
    let mut signals = r.tracks.map(|t| {
        if t.mute {
            Signal::Muted
        } else {
            Signal::Silent
        }
    });
    let mut clipped = 0;
    r.validate(sources.map(Pcm::frames))?;
    let active: [Option<ActiveTrack<'_>>; 3] = core::array::from_fn(|i| {
        let t = r.tracks[i];
        if t.mute {
            None
        } else {
            Some(ActiveTrack {
                start: t.start,
                end: t.start + (t.to - t.from),
                from: t.from,
                gain: i64::from(t.gain),
                bytes: sources[i].bytes(),
            })
        }
    });
    let mut pcm = vec![0u8; r.frames as usize * 4];
    for (idx, out) in pcm.chunks_exact_mut(4).enumerate() {
        let frame = idx as u32;
        let mut sum = 0i64;
        for (slot, track) in active.iter().enumerate() {
            if let Some(track) = track
                && let Some(product) = track.sample_product(frame)
            {
                signals[slot].observe(product);
                sum += product;
            }
        }
        let rounded = rounded(sum);
        if i16::try_from(rounded).is_err() {
            clipped += 1;
        }
        let sample = (rounded.clamp(-32768, 32767) as i16).to_le_bytes();
        out[0] = sample[0];
        out[1] = sample[1];
        out[2] = sample[0];
        out[3] = sample[1];
    }
    Ok(Mix {
        pcm,
        signals,
        clipped,
    })
}

pub fn verify_mix(
    sources: [Pcm<'_, 1>; 3],
    r: &Recipe,
    expected_pcm: &[u8],
) -> Result<(), MixMismatch> {
    r.validate(sources.map(Pcm::frames))
        .map_err(MixMismatch::Recipe)?;
    let active: [Option<ActiveTrack<'_>>; 3] = core::array::from_fn(|i| {
        let t = r.tracks[i];
        if t.mute {
            None
        } else {
            Some(ActiveTrack {
                start: t.start,
                end: t.start + (t.to - t.from),
                from: t.from,
                gain: i64::from(t.gain),
                bytes: sources[i].bytes(),
            })
        }
    });
    let frame_sample = |frame: u32| -> [u8; 2] {
        let mut sum = 0i64;
        for track in active.iter().flatten() {
            if let Some(product) = track.sample_product(frame) {
                sum += product;
            }
        }
        (rounded(sum).clamp(-32768, 32767) as i16).to_le_bytes()
    };
    let expected_len = r.frames as usize * 4;
    let complete_frames = (expected_pcm.len() / 4).min(r.frames as usize);
    for (idx, actual) in expected_pcm[..complete_frames * 4]
        .chunks_exact(4)
        .enumerate()
    {
        let sample = frame_sample(idx as u32);
        if actual[0] != sample[0] || actual[1] != sample[1] {
            return Err(MixMismatch::Sample(idx, 0));
        }
        if actual[2] != sample[0] || actual[3] != sample[1] {
            return Err(MixMismatch::Sample(idx, 1));
        }
    }
    if expected_pcm.len() != expected_len {
        let min_len = expected_pcm.len().min(expected_len);
        let tail_start = complete_frames * 4;
        if min_len > tail_start {
            let sample = frame_sample(complete_frames as u32);
            let pair = [sample[0], sample[1], sample[0], sample[1]];
            for (k, &b) in expected_pcm[tail_start..min_len].iter().enumerate() {
                if b != pair[k] {
                    let pos = tail_start + k;
                    return Err(MixMismatch::Sample(pos / 4, (pos % 4) / 2));
                }
            }
        }
        return Err(MixMismatch::Sample(min_len / 4, (min_len % 4) / 2));
    }
    Ok(())
}
