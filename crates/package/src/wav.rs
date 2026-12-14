use stemproof_audio::pcm::{Pcm, mono};
pub fn source(w: &[u8]) -> Result<Pcm<'_, 1>, &'static str> {
    mono(crate::riff::source(w)?, 48000, 1)
}
