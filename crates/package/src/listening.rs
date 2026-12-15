//! Never inherit a RIFF header or ancillary bytes from the source files.
pub fn write(pcm: &[u8]) -> Result<Vec<u8>, &'static str> {
    crate::riff::write(pcm, None)
}
