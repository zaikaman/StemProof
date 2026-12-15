use crate::pcm::Pcm;
/// Interleaved min/max with a final short bucket. At most 16K display columns.
pub fn peaks(source: Pcm<'_, 1>, width: u32) -> Result<Vec<i16>, &'static str> {
    if width == 0 || source.frames().div_ceil(width) > 16384 {
        return Err("PEAK_LIMIT");
    }
    let mut result = Vec::with_capacity(2 * source.frames().div_ceil(width) as usize);
    for chunk in source
        .bytes()
        .chunks(width.min(source.frames()) as usize * 2)
    {
        let mut low = i16::MAX;
        let mut high = i16::MIN;
        for pair in chunk.chunks_exact(2) {
            let sample = i16::from_le_bytes([pair[0], pair[1]]);
            low = low.min(sample);
            high = high.max(sample);
        }
        result.extend([low, high]);
    }
    Ok(result)
}
