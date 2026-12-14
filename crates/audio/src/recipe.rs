use crate::pcm::MAX;
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Track {
    pub from: u32,
    pub to: u32,
    pub start: u32,
    pub gain: u32,
    pub mute: bool,
}
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Recipe {
    pub kind: u8,
    pub frames: u32,
    pub tracks: [Track; 3],
}
impl Recipe {
    pub fn parse(b: &[u8]) -> Result<Self, &'static str> {
        if b.len() != 57 || b[0] != 1 || b[1] > 1 {
            return Err("RECIPE_VERSION");
        }
        let n = |i: usize| u32::from_be_bytes(b[i..i + 4].try_into().unwrap());
        let frames = n(2);
        let mut tracks = [Track {
            from: 0,
            to: 0,
            start: 0,
            gain: 0,
            mute: false,
        }; 3];
        for (j, t) in tracks.iter_mut().enumerate() {
            let i = 6 + 17 * j;
            if b[i + 16] > 1 {
                return Err("MUTE");
            }
            *t = Track {
                from: n(i),
                to: n(i + 4),
                start: n(i + 8),
                gain: n(i + 12),
                mute: b[i + 16] == 1,
            };
        }
        let r = Self {
            kind: b[1],
            frames,
            tracks,
        };
        r.validate([MAX as u32; 3])?;
        Ok(r)
    }
    pub fn validate(&self, lengths: [u32; 3]) -> Result<(), &'static str> {
        if self.kind > 1 || !(1..=MAX as u32).contains(&self.frames) {
            return Err("RECIPE_RANGE");
        }
        for (t, len) in self.tracks.iter().zip(lengths) {
            if t.from >= t.to
                || t.to > len
                || t.gain > 131072
                || t.start
                    .checked_add(t.to - t.from)
                    .is_none_or(|end| end > self.frames)
            {
                return Err("TRACK_RANGE");
            }
        }
        Ok(())
    }
    pub fn encode(&self) -> [u8; 57] {
        let mut b = [0; 57];
        b[0] = 1;
        b[1] = self.kind;
        b[2..6].copy_from_slice(&self.frames.to_be_bytes());
        for (t, out) in self.tracks.iter().zip(b[6..].chunks_exact_mut(17)) {
            for (field, v) in out.chunks_exact_mut(4).zip([t.from, t.to, t.start, t.gain]) {
                field.copy_from_slice(&v.to_be_bytes())
            }
            out[16] = u8::from(t.mute);
        }
        b
    }
}
