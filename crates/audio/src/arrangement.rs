//! Canonical arrangement. Source indices refer to the purchase, never to a mixer channel.
use crate::pcm::{MAX, mono, stereo};

pub const MAX_SOURCES: usize = 32;
pub const MAX_TRACKS: usize = 64;
pub const MAX_CLIPS: usize = 512;
pub const MAX_SOURCE_BYTES: usize = 128 << 20;
pub const UNITY: u32 = 65536;
pub const PAN: i16 = 10000;
pub const REUSE: u16 = 256;
pub const BALANCE: u16 = 512;
pub const MAX_RECIPE: usize = 10 + MAX_TRACKS * 7 + MAX_CLIPS * 22;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Track {
    pub gain: u32,
    pub pan: i16,
    pub mute: bool,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Clip {
    pub source: u8,
    pub track: u8,
    pub from: u32,
    pub to: u32,
    pub start: u32,
    pub fade_in: u32,
    pub fade_out: u32,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Arrangement {
    pub kind: u8,
    pub frames: u32,
    pub sources: u8,
    pub tracks: Vec<Track>,
    pub clips: Vec<Clip>,
}
#[derive(Clone, Copy)]
pub struct Source<'a> {
    bytes: &'a [u8],
    channels: usize,
    pub digest: [u8; 32],
}
impl<'a> Source<'a> {
    pub fn new(bytes: &'a [u8], channels: u8) -> Result<Self, &'static str> {
        let digest = match channels {
            1 => mono(bytes, 48000, 1)?.digest(),
            2 => stereo(bytes)?.digest(),
            _ => return Err("CHANNELS"),
        };
        Ok(Self {
            bytes,
            channels: channels.into(),
            digest,
        })
    }
    pub fn frames(self) -> u32 {
        (self.bytes.len() / (2 * self.channels)) as u32
    }
    fn sample(self, frame: u32, channel: usize) -> i64 {
        let i = (frame as usize * self.channels + channel.min(self.channels - 1)) * 2;
        i16::from_le_bytes([self.bytes[i], self.bytes[i + 1]]).into()
    }
}

impl Arrangement {
    fn validate(&self) -> Result<(), &'static str> {
        if self.kind > 1
            || !(1..=MAX).contains(&(self.frames as usize))
            || !(1..=MAX_SOURCES).contains(&(self.sources as usize))
            || !(1..=MAX_TRACKS).contains(&self.tracks.len())
            || !(1..=MAX_CLIPS).contains(&self.clips.len())
        {
            return Err("ARRANGEMENT_RANGE");
        }
        if self
            .tracks
            .iter()
            .any(|t| t.gain > 2 * UNITY || !(-PAN..=PAN).contains(&t.pan))
        {
            return Err("TRACK_RANGE");
        }
        let mut used = vec![false; self.sources as usize];
        let mut work = 0u64;
        for c in &self.clips {
            if c.source >= self.sources
                || c.track as usize >= self.tracks.len()
                || c.from >= c.to
                || c.fade_in.saturating_add(c.fade_out) >= c.to - c.from
                || c.to > MAX as u32
                || c.start > self.frames
                || c.to - c.from > self.frames - c.start
            {
                return Err("CLIP_RANGE");
            }
            used[c.source as usize] = true;
            work += u64::from(c.to - c.from);
        }
        if work > 32 * MAX as u64 {
            return Err("RENDER_LIMIT");
        }
        if used.contains(&false) {
            return Err("UNUSED_SOURCE");
        }
        Ok(())
    }

    pub fn encode(&self) -> Result<Vec<u8>, &'static str> {
        self.validate()?;
        // Keep the signed representation unique, including the archived v2 purchases.
        let fades = self.clips.iter().any(|c| c.fade_in != 0 || c.fade_out != 0);
        let mut b = vec![if fades { 3 } else { 2 }, self.kind];
        b.extend(self.frames.to_be_bytes());
        b.extend([self.sources, self.tracks.len() as u8]);
        b.extend((self.clips.len() as u16).to_be_bytes());
        for t in &self.tracks {
            b.extend(t.gain.to_be_bytes());
            b.extend(t.pan.to_be_bytes());
            b.push(t.mute.into());
        }
        for c in &self.clips {
            b.extend([c.source, c.track]);
            for v in [c.from, c.to, c.start] {
                b.extend(v.to_be_bytes());
            }
            if fades {
                b.extend(c.fade_in.to_be_bytes());
                b.extend(c.fade_out.to_be_bytes());
            }
        }
        Ok(b)
    }

    pub fn parse(b: &[u8]) -> Result<Self, &'static str> {
        if b.len() < 10 || !matches!(b[0], 2 | 3) {
            return Err("RECIPE_VERSION");
        }
        let fades = b[0] == 3;
        let stride = if fades { 22 } else { 14 };
        let nt = b[7] as usize;
        let nc = u16::from_be_bytes([b[8], b[9]]) as usize;
        if nt > MAX_TRACKS || nc > MAX_CLIPS || b.len() != 10 + 7 * nt + stride * nc {
            return Err("RECIPE_LENGTH");
        }
        let read = |s: &[u8]| u32::from_be_bytes(s[..4].try_into().unwrap());
        let (tracks, clips) = b[10..].split_at(7 * nt);
        let mut a = Self {
            kind: b[1],
            frames: read(&b[2..]),
            sources: b[6],
            tracks: Vec::with_capacity(nt),
            clips: Vec::with_capacity(nc),
        };
        for t in tracks.chunks_exact(7) {
            if t[6] > 1 {
                return Err("MUTE");
            }
            a.tracks.push(Track {
                gain: read(t),
                pan: i16::from_be_bytes([t[4], t[5]]),
                mute: t[6] == 1,
            });
        }
        for c in clips.chunks_exact(stride) {
            a.clips.push(Clip {
                source: c[0],
                track: c[1],
                from: read(&c[2..]),
                to: read(&c[6..]),
                start: read(&c[10..]),
                fade_in: if fades { read(&c[14..]) } else { 0 },
                fade_out: if fades { read(&c[18..]) } else { 0 },
            });
        }
        if fades && a.clips.iter().all(|c| c.fade_in == 0 && c.fade_out == 0) {
            return Err("NON_CANONICAL_RECIPE");
        }
        a.validate()?;
        Ok(a)
    }

    pub fn required_flags(&self, lengths: &[u32]) -> Result<Vec<u16>, &'static str> {
        self.validate()?;
        if lengths.len() != self.sources as usize {
            return Err("SOURCE_COUNT");
        }
        let mut seen = vec![false; lengths.len()];
        let mut flags = vec![0; lengths.len()];
        for c in &self.clips {
            let i = c.source as usize;
            if c.to > lengths[i] || lengths[i] > MAX as u32 {
                return Err("SOURCE_LENGTH");
            }
            let t = self.tracks[c.track as usize];
            for (active, bit) in [
                (c.from != 0 || c.to != lengths[i], 4),
                (c.start != 0, 8),
                (t.gain != UNITY || c.fade_in != 0 || c.fade_out != 0, 16),
                (t.mute || t.gain == 0, 32),
                (self.kind == 1, 64),
                (seen[i], REUSE),
                (t.pan != 0, BALANCE),
            ] {
                if active {
                    flags[i] |= bit;
                }
            }
            seen[i] = true;
        }
        Ok(flags)
    }

    /// Sum products at full precision in bounded blocks. Even MAX_CLIPS overlapping
    /// at full gain stay below 2^55. Round once, ties away from zero.
    pub fn stream(
        &self,
        sources: &[Source<'_>],
        emit: impl FnMut([i16; 2]) -> Result<(), &'static str>,
    ) -> Result<u32, &'static str> {
        self.stream_range(sources, 0, self.frames, emit)
    }

    /// Render a frame subrange `[from, to)` in bounded stack blocks without allocating full PCM.
    pub fn stream_range(
        &self,
        sources: &[Source<'_>],
        from: u32,
        to: u32,
        mut emit: impl FnMut([i16; 2]) -> Result<(), &'static str>,
    ) -> Result<u32, &'static str> {
        if sources.len() != self.sources as usize {
            return Err("SOURCE_COUNT");
        }
        self.required_flags(&sources.iter().map(|s| s.frames()).collect::<Vec<_>>())?;
        if sources.iter().map(|s| s.bytes.len()).sum::<usize>() > MAX_SOURCE_BYTES {
            return Err("SOURCE_LIMIT");
        }
        if from > to || to > self.frames {
            return Err("CLIP_RANGE");
        }
        const BLOCK: usize = 1024;
        const SCALE: i64 = UNITY as i64 * PAN as i64;
        let mut clipped = 0;
        let mut base = from;
        while base < to {
            let end = to.min(base + BLOCK as u32);
            let mut sums = [[0i64; 2]; BLOCK];
            for c in &self.clips {
                let t = self.tracks[c.track as usize];
                if t.mute || t.gain == 0 {
                    continue;
                }
                let src = sources[c.source as usize];
                let weights = [PAN - t.pan.max(0), PAN + t.pan.min(0)].map(i64::from);
                for f in base.max(c.start)..end.min(c.start + c.to - c.from) {
                    let pos = f - c.start;
                    let remaining = c.to - c.from - 1 - pos;
                    // Linear ramps include the silent endpoint. Round the Q16
                    // gain before applying balance so the accumulator stays bounded.
                    let ramp = |n: u32, d: u32| {
                        (i64::from(t.gain) * i64::from(n) + i64::from(d / 2)) / i64::from(d)
                    };
                    let gain = if pos < c.fade_in {
                        ramp(pos, c.fade_in)
                    } else if remaining < c.fade_out {
                        ramp(remaining, c.fade_out)
                    } else {
                        i64::from(t.gain)
                    };
                    for (ch, w) in weights.iter().enumerate() {
                        sums[(f - base) as usize][ch] += src.sample(c.from + pos, ch) * w * gain;
                    }
                }
            }
            for pair in &sums[..(end - base) as usize] {
                let samples = pair.map(|s| s.signum() * ((s.abs() + SCALE / 2) / SCALE));
                if samples.iter().any(|&s| i16::try_from(s).is_err()) {
                    clipped += 1;
                }
                emit(samples.map(|s| s.clamp(-32768, 32767) as i16))?;
            }
            base = end;
        }
        Ok(clipped)
    }

    pub fn render(&self, sources: &[Source<'_>]) -> Result<(Vec<u8>, u32), &'static str> {
        self.validate()?;
        let mut pcm = Vec::with_capacity(self.frames as usize * 4);
        let clipped = self.stream(sources, |pair| {
            for s in pair {
                pcm.extend(s.to_le_bytes());
            }
            Ok(())
        })?;
        Ok((pcm, clipped))
    }
}
