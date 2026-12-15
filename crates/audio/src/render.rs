use crate::audibility::{Signal, rounded};
pub struct Mix {
    pub pcm: Vec<u8>,
    pub signals: [Signal; 3],
    pub clipped: u32,
}
use crate::{pcm::Pcm, recipe::Recipe};
pub fn render(sources: [Pcm<'_, 1>; 3], r: &Recipe) -> Result<Vec<u8>, &'static str> {
    Ok(analyze(sources, r)?.pcm)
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
    let mut pcm = Vec::with_capacity(r.frames as usize * 4);
    for frame in 0..r.frames {
        let mut sum = 0i64;
        for ((t, source), signal) in r.tracks.iter().zip(sources).zip(&mut signals) {
            if t.mute || frame < t.start {
                continue;
            }
            let i = frame - t.start + t.from;
            if i < t.to {
                let product = i64::from(source.sample(i).ok_or("TRACK_RANGE")?) * i64::from(t.gain);
                signal.observe(product);
                sum += product;
            }
        }
        let rounded = rounded(sum);
        if i16::try_from(rounded).is_err() {
            clipped += 1
        }
        let sample = (rounded.clamp(-32768, 32767) as i16).to_le_bytes();
        pcm.extend_from_slice(&sample);
        pcm.extend_from_slice(&sample);
    }
    Ok(Mix {
        pcm,
        signals,
        clipped,
    })
}
