use crate::{pcm::Pcm, recipe::Recipe};
pub fn render(sources: [Pcm<'_, 1>; 3], r: &Recipe) -> Result<Vec<u8>, &'static str> {
    r.validate(sources.map(Pcm::frames))?;
    let mut pcm = Vec::with_capacity(r.frames as usize * 4);
    for frame in 0..r.frames {
        let mut sum = 0i64;
        for (t, source) in r.tracks.iter().zip(sources) {
            if t.mute || frame < t.start {
                continue;
            }
            let i = frame - t.start + t.from;
            if i < t.to {
                sum += i64::from(source.sample(i).ok_or("TRACK_RANGE")?) * i64::from(t.gain)
            }
        }
        let rounded = sum.signum() * ((sum.abs() + 32768) / 65536);
        let sample = (rounded.clamp(-32768, 32767) as i16).to_le_bytes();
        pcm.extend_from_slice(&sample);
        pcm.extend_from_slice(&sample);
    }
    Ok(pcm)
}
