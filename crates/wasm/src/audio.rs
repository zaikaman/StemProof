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

#[wasm_bindgen]
pub struct IngestedAudio {
    wav: Vec<u8>,
    info: String,
}

#[wasm_bindgen]
impl IngestedAudio {
    #[wasm_bindgen(getter)]
    pub fn info(&self) -> String {
        self.info.clone()
    }
    #[wasm_bindgen(js_name = takeWav)]
    pub fn take_wav(self) -> Vec<u8> {
        self.wav
    }
}

fn ingested_result(c: stemproof_audio::ingest::CanonicalAudio) -> IngestedAudio {
    let info = json!({
        "digest": Fixed(c.digest),
        "channels": c.channels,
        "frames": c.frames,
        "offset": c.pcm_offset,
        "converted": c.converted,
        "sourceFormat": c.source_format,
        "sourceRate": c.source_rate,
        "sourceChannels": c.source_channels,
        "sourceBits": c.source_bits,
        "hasEvidence": c.evidence.is_some(),
    })
    .to_string();
    IngestedAudio { wav: c.wav, info }
}

/// Pure-Rust canonical ingest for WAV (PCM 8/16/24/32, float 32/64, extensible), FLAC, and AIFF.
/// Preserves mono/stereo by default unless `force_mono` is true.
#[wasm_bindgen(js_name = ingestAudio)]
pub fn ingest_audio(bytes: &[u8], force_mono: bool) -> Result<IngestedAudio, BindingError> {
    Ok(ingested_result(stemproof_audio::ingest::ingest_bytes(
        bytes, force_mono,
    )?))
}

/// Deterministically remix, sinc-resample, and quantize interleaved `f32` PCM into canonical
/// 48 kHz PCM16 WAV (used after Web Audio decodes lossy formats such as MP3/Opus/AAC).
#[wasm_bindgen(js_name = resampleToCanonical)]
pub fn resample_to_canonical(
    interleaved: &[f32],
    sample_rate: u32,
    channels: u16,
    force_mono: bool,
    source_format: &str,
) -> Result<IngestedAudio, BindingError> {
    let label: &'static str = match source_format {
        "mp3" => "mp3",
        "ogg" => "ogg",
        "opus" => "opus",
        "m4a" => "m4a",
        "aac" => "aac",
        "flac" => "flac",
        "aiff" => "aiff",
        "wav" => "wav",
        _ => "pcm",
    };
    Ok(ingested_result(stemproof_audio::ingest::canonicalize_f32(
        interleaved,
        sample_rate,
        channels,
        force_mono,
        label,
    )?))
}

/// Streaming SHA-256 hasher so large orphan backups can be deduplicated in bounded chunks.
#[wasm_bindgen]
pub struct Sha256Hasher {
    inner: sha2::Sha256,
}

#[wasm_bindgen]
impl Sha256Hasher {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Self {
        Self {
            inner: <sha2::Sha256 as sha2::Digest>::new(),
        }
    }
    pub fn update(&mut self, chunk: &[u8]) {
        sha2::Digest::update(&mut self.inner, chunk);
    }
    pub fn finish(self) -> String {
        hex::encode(sha2::Digest::finalize(self.inner))
    }
}

/// Fast container inspection returning embedded evidence presence, canonical stereo master digest,
/// and frame count without duplicating audio buffers to JS.
#[wasm_bindgen(js_name = peekContainer)]
pub fn peek_container(bytes: &[u8]) -> Result<String, BindingError> {
    let container = stemproof_verification::rendition::read_container(bytes)?;
    let frames = container.pcm.len() / 4;
    let digest = stereo(&container.pcm)?.digest();
    Ok(json!({
        "hasEvidence": container.embedded.is_some(),
        "masterDigest": hex::encode(digest),
        "frames": frames,
    })
    .to_string())
}

/// Fast header-only master digest extraction for `.stpf` evidence pairing in batch verification.
#[wasm_bindgen(js_name = peekEvidenceMasterDigest)]
pub fn peek_evidence_master_digest(bytes: &[u8]) -> Result<String, BindingError> {
    Ok(hex::encode(
        stemproof_package::multitrack::peek_master_digest(bytes)?.0,
    ))
}

/// Embed validated `stpf` evidence into a canonical WAV or FLAC without re-encoding audio.
#[wasm_bindgen(js_name = embedEvidence)]
pub fn embed_evidence(audio: &[u8], backup: &[u8]) -> Result<Vec<u8>, BindingError> {
    let expected = stemproof_package::multitrack::peek_master_digest(backup)?;
    if audio.starts_with(b"fLaC") {
        let (pcm, _) = stemproof_audio::flac::decode_canonical_stereo(audio)?;
        if stereo(&pcm)?.digest() != expected.0 {
            return Err("MASTER_MISMATCH".into());
        }
        return Ok(stemproof_package::flac_evidence::write(audio, backup)?);
    }
    let (pcm, _) = stemproof_package::riff::read(audio)?;
    if stereo(pcm)?.digest() != expected.0 {
        return Err("MASTER_MISMATCH".into());
    }
    Ok(stemproof_package::riff::write(pcm, Some(backup))?)
}

/// Compute the deterministic audio differential diagnostic between two stereo 48 kHz WAV/FLAC files.
#[wasm_bindgen(js_name = diffAudio)]
pub fn diff_audio(expected_bytes: &[u8], actual_bytes: &[u8]) -> Result<String, BindingError> {
    let exp = stemproof_audio::ingest::ingest_bytes(expected_bytes, false)?;
    let act = stemproof_audio::ingest::ingest_bytes(actual_bytes, false)?;
    if exp.channels != 2 || act.channels != 2 {
        return Err("CHANNELS".into());
    }
    let exp_pcm = &exp.wav[exp.pcm_offset..exp.pcm_offset + exp.frames as usize * 4];
    let act_pcm = &act.wav[act.pcm_offset..act.pcm_offset + act.frames as usize * 4];
    let diff = stemproof_audio::diff::analyze(exp_pcm, act_pcm);
    Ok(stemproof_verification::rendition::diff_json(&diff).to_string())
}

/// Compute the canonical digest to sign for a `stemproof/rendition/1` manifest.
#[wasm_bindgen(js_name = renditionDigest)]
pub fn rendition_digest(raw: &[u8]) -> Result<Vec<u8>, BindingError> {
    let r = stemproof_package::rendition::Rendition::decode(raw)?;
    Ok(r.digest().0.to_vec())
}

/// Review a signed derived delivery rendition (`stemproof/rendition/1`) against its parent `.stpf`.
#[wasm_bindgen(js_name = reviewRendition)]
pub fn review_rendition(
    delivery: &[u8],
    backup: &[u8],
    rendition: &[u8],
    brief: &[u8],
    policy: &[u8],
    validators: &[u8],
) -> String {
    let report = stemproof_verification::rendition::review(
        delivery, backup, rendition, brief, policy, validators,
    );
    json!({"report": report, "manifest": report.manifest}).to_string()
}
