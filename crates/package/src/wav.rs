use stemproof_audio::pcm::{Pcm, mono};
pub fn source(w: &[u8]) -> Result<Pcm<'_, 1>, &'static str> {
    mono(crate::riff::source(w)?, 48000, 1)
}
/// Canonical container for preview and revalidation of locally retained PCM.
pub fn mono_file(pcm: &[u8]) -> Result<Vec<u8>, &'static str> {
    stemproof_audio::pcm::mono(pcm, 48000, 1)?;
    let n = pcm.len() as u32;
    let mut wav = Vec::with_capacity(pcm.len() + 44);
    wav.extend(b"RIFF");
    wav.extend((36 + n).to_le_bytes());
    wav.extend(b"WAVEfmt ");
    wav.extend(16u32.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(1u16.to_le_bytes());
    wav.extend(48000u32.to_le_bytes());
    wav.extend(96000u32.to_le_bytes());
    wav.extend(2u16.to_le_bytes());
    wav.extend(16u16.to_le_bytes());
    wav.extend(b"data");
    wav.extend(n.to_le_bytes());
    wav.extend(pcm);
    Ok(wav)
}
