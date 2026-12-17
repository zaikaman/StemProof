use stemproof_audio::{
    pcm::*,
    recipe::Recipe,
    render::{MixMismatch, verify_mix},
};
use stemproof_package::manifest::Manifest;
#[derive(Debug, PartialEq, Eq)]
pub enum AudioError {
    Source(usize),
    Recipe,
    Sample(usize, usize),
    Master,
}
pub fn reproduce(m: &Manifest, sources: [&[u8]; 3], pcm: &[u8]) -> Result<(), AudioError> {
    let digest = verify_sources_and_mix(m, sources, pcm)?;
    if digest != m.edition.master_digest.0 {
        return Err(AudioError::Master);
    }
    Ok(())
}
pub fn reproduce_with_digest(
    m: &Manifest,
    sources: [&[u8]; 3],
    pcm: &[u8],
    master_digest: [u8; 32],
) -> Result<(), AudioError> {
    check_sources_and_mix(m, sources, pcm)?;
    if master_digest != m.edition.master_digest.0 {
        return Err(AudioError::Master);
    }
    Ok(())
}
fn check_sources_and_mix(m: &Manifest, sources: [&[u8]; 3], pcm: &[u8]) -> Result<(), AudioError> {
    let source = |i: usize| {
        let mono = mono(sources[i], 48000, 1).map_err(|_| AudioError::Source(i))?;
        if mono.digest() != m.purchase.items[i].source.0 {
            return Err(AudioError::Source(i));
        }
        Ok(mono)
    };
    let recipe = Recipe::parse(&m.edition.recipe.0).map_err(|_| AudioError::Recipe)?;
    verify_mix([source(0)?, source(1)?, source(2)?], &recipe, pcm).map_err(|e| match e {
        MixMismatch::Recipe(_) => AudioError::Recipe,
        MixMismatch::Sample(frame, channel) => AudioError::Sample(frame, channel),
    })
}
fn verify_sources_and_mix(
    m: &Manifest,
    sources: [&[u8]; 3],
    pcm: &[u8],
) -> Result<[u8; 32], AudioError> {
    check_sources_and_mix(m, sources, pcm)?;
    Ok(stereo(pcm).map_err(|_| AudioError::Master)?.digest())
}
