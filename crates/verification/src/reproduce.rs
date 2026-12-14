use stemproof_audio::{pcm::*, recipe::Recipe, render::render};
use stemproof_package::manifest::Manifest;
#[derive(Debug, PartialEq, Eq)]
pub enum AudioError {
    Source(usize),
    Recipe,
    Sample(usize, usize),
    Master,
}
pub fn reproduce(m: &Manifest, sources: [&[u8]; 3], pcm: &[u8]) -> Result<(), AudioError> {
    let source = |i: usize| {
        let mono = mono(sources[i], 48000, 1).map_err(|_| AudioError::Source(i))?;
        if mono.digest() != m.purchase.items[i].source.0 {
            return Err(AudioError::Source(i));
        }
        Ok(mono)
    };
    let recipe = Recipe::parse(&m.edition.recipe.0).map_err(|_| AudioError::Recipe)?;
    let expected =
        render([source(0)?, source(1)?, source(2)?], &recipe).map_err(|_| AudioError::Recipe)?;
    if expected != pcm {
        let pos = expected
            .iter()
            .zip(pcm)
            .position(|(a, b)| a != b)
            .unwrap_or(expected.len().min(pcm.len()));
        return Err(AudioError::Sample(pos / 4, pos % 4 / 2));
    }
    if stereo(pcm).map_err(|_| AudioError::Master)?.digest() != m.edition.master_digest.0 {
        return Err(AudioError::Master);
    }
    Ok(())
}
