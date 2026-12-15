use super::*;
use stemproof_audio::{
    audibility::Signal,
    pcm::{mono, stereo},
    recipe::Recipe,
    render::analyze,
};

#[wasm_bindgen(js_name=sourcePeaks)]
pub fn source_peaks(bytes: &[u8], bucket: u32) -> Result<Vec<i16>, BindingError> {
    Ok(stemproof_audio::peaks::peaks(
        mono(bytes, 48000, 1)?,
        bucket,
    )?)
}

#[wasm_bindgen]
pub struct StudioMix {
    pcm: Vec<u8>,
    info: String,
}
#[wasm_bindgen]
impl StudioMix {
    #[wasm_bindgen(getter)]
    pub fn info(&self) -> String {
        self.info.clone()
    }
    #[wasm_bindgen(js_name=takePcm)]
    pub fn take_pcm(self) -> Vec<u8> {
        self.pcm
    }
}

#[wasm_bindgen(js_name=renderMix)]
pub fn render_mix(
    recipe: &[u8],
    drums: &[u8],
    bass: &[u8],
    keys: &[u8],
) -> Result<StudioMix, BindingError> {
    let sources = [
        mono(drums, 48000, 1)?,
        mono(bass, 48000, 1)?,
        mono(keys, 48000, 1)?,
    ];
    let mix = analyze(sources, &Recipe::parse(recipe)?)?;
    let signals = mix.signals.map(|s| match s {
        Signal::Muted => "muted",
        Signal::Silent => "silent",
        Signal::Active => "active",
    });
    let info =
        json!({"signals":signals,"clipped":mix.clipped,"hash":Fixed(stereo(&mix.pcm)?.digest())});
    Ok(StudioMix {
        pcm: mix.pcm,
        info: info.to_string(),
    })
}
