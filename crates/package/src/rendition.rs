//! Signed derived delivery renditions (`stemproof/rendition/1`).
//! Lets an authorized editor attest loudness-adjusted WAV/FLAC or lossy MP3/Opus/AAC
//! deliverables derived from an already-settled canonical master without weakening
//! exact-PCM checks on unsigned edits or bypassing musician grant permissions.

use crate::{limits, scalars::*, signatures};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const SCHEMA: &str = "stemproof/rendition/1";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TransformKind {
    LosslessTranscode,
    LossyTranscode,
    Gain,
    Trim,
    GainAndTrim,
}

impl TransformKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::LosslessTranscode => "lossless_transcode",
            Self::LossyTranscode => "lossy_transcode",
            Self::Gain => "gain",
            Self::Trim => "trim",
            Self::GainAndTrim => "gain_and_trim",
        }
    }

    fn tag(self) -> u8 {
        match self {
            Self::LosslessTranscode => 0,
            Self::LossyTranscode => 1,
            Self::Gain => 2,
            Self::Trim => 3,
            Self::GainAndTrim => 4,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenditionDelivery {
    pub digest: Hash,
    pub size_bytes: u64,
    pub container: String,
    pub codec: String,
    pub sample_rate: u32,
    pub channels: u8,
    pub frames: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bitrate_kbps: Option<u32>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RenditionTransform {
    pub kind: TransformKind,
    /// Gain in hundredths of a decibel (`+50` = `+0.50 dB`, `-100` = `-1.00 dB`).
    pub gain_millibels: i32,
    pub head_trim_frames: u32,
    pub tail_trim_frames: u32,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Rendition {
    pub schema: String,
    pub parent_edition_digest: Hash,
    pub parent_master_digest: Hash,
    pub editor: Hash,
    pub delivery: RenditionDelivery,
    pub transform: RenditionTransform,
    pub signature: Fixed<64>,
}

/// Domain-separated SHA-256 of the exact delivered file bytes.
pub fn delivery_file_digest(bytes: &[u8]) -> Hash {
    let mut h = Sha256::new();
    h.update(b"StemProof/v1/rendition-file\0");
    h.update((bytes.len() as u64).to_be_bytes());
    h.update(bytes);
    Fixed(h.finalize().into())
}

/// Sniff canonical container and codec identifiers from file magic bytes.
pub fn sniff_container(bytes: &[u8]) -> Option<(&'static str, &'static str)> {
    if bytes.len() >= 12 && &bytes[..4] == b"RIFF" && &bytes[8..12] == b"WAVE" {
        return Some(("wav", "pcm"));
    }
    if bytes.len() >= 4 && &bytes[..4] == b"fLaC" {
        return Some(("flac", "flac"));
    }
    if bytes.len() >= 36 && &bytes[..4] == b"OggS" {
        if bytes[28..].windows(8).take(16).any(|w| w == b"OpusHead") {
            return Some(("ogg", "opus"));
        }
        if bytes[28..].windows(7).take(16).any(|w| w == b"\x01vorbis") {
            return Some(("ogg", "vorbis"));
        }
        return Some(("ogg", "ogg"));
    }
    if bytes.len() >= 3 && &bytes[..3] == b"ID3" {
        return Some(("mp3", "mp3"));
    }
    if bytes.len() >= 4 && bytes[0] == 0xFF && (bytes[1] & 0xE0) == 0xE0 {
        let layer = (bytes[1] >> 1) & 0x03;
        if layer == 0x01 {
            return Some(("mp3", "mp3"));
        }
        if (bytes[1] & 0xF6) == 0xF0 {
            return Some(("aac", "aac"));
        }
    }
    if bytes.len() >= 12 && &bytes[4..8] == b"ftyp" {
        return Some(("m4a", "aac"));
    }
    None
}

impl Rendition {
    pub fn decode(raw: &[u8]) -> Result<Self, &'static str> {
        limits::json(raw, limits::RECORD, 256).map_err(|_| "BAD_RENDITION")?;
        let r: Self = record(raw).map_err(|_| "BAD_RENDITION")?;
        r.validate_shape()?;
        Ok(r)
    }

    pub fn validate_shape(&self) -> Result<(), &'static str> {
        if self.schema != SCHEMA {
            return Err("BAD_RENDITION");
        }
        let d = &self.delivery;
        if d.size_bytes == 0
            || d.size_bytes > limits::WAV as u64
            || d.container.is_empty()
            || d.container.len() > 16
            || !d
                .container
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            || d.codec.is_empty()
            || d.codec.len() > 16
            || !d
                .codec
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            || !(8_000..=192_000).contains(&d.sample_rate)
            || !(1..=2).contains(&d.channels)
            || d.frames == 0
            || d.frames as usize > stemproof_audio::pcm::MAX + 8192
        {
            return Err("BAD_RENDITION");
        }
        let t = &self.transform;
        if !(-6_000..=6_000).contains(&t.gain_millibels) {
            return Err("BAD_RENDITION");
        }
        let has_gain = t.gain_millibels != 0;
        let has_trim = t.head_trim_frames > 0 || t.tail_trim_frames > 0;
        let valid_combo = match t.kind {
            TransformKind::LosslessTranscode | TransformKind::LossyTranscode => {
                !has_gain && !has_trim
            }
            TransformKind::Gain => has_gain && !has_trim,
            TransformKind::Trim => !has_gain && has_trim,
            TransformKind::GainAndTrim => has_gain && has_trim,
        };
        if !valid_combo {
            return Err("BAD_RENDITION");
        }
        if t.kind == TransformKind::LosslessTranscode
            && !matches!(d.container.as_str(), "wav" | "flac")
        {
            return Err("BAD_RENDITION");
        }
        Ok(())
    }

    pub fn digest(&self) -> Hash {
        let mut h = Sha256::new();
        h.update(b"StemProof/v1/rendition\0");
        h.update(self.parent_edition_digest.0);
        h.update(self.parent_master_digest.0);
        h.update(self.editor.0);
        h.update(self.delivery.digest.0);
        h.update(self.delivery.size_bytes.to_be_bytes());
        let c = self.delivery.container.as_bytes();
        h.update((c.len() as u16).to_be_bytes());
        h.update(c);
        let codec = self.delivery.codec.as_bytes();
        h.update((codec.len() as u16).to_be_bytes());
        h.update(codec);
        h.update(self.delivery.sample_rate.to_be_bytes());
        h.update([self.delivery.channels]);
        h.update(self.delivery.frames.to_be_bytes());
        h.update(self.delivery.bitrate_kbps.unwrap_or(0).to_be_bytes());
        h.update([self.transform.kind.tag()]);
        h.update(self.transform.gain_millibels.to_be_bytes());
        h.update(self.transform.head_trim_frames.to_be_bytes());
        h.update(self.transform.tail_trim_frames.to_be_bytes());
        Fixed(h.finalize().into())
    }

    pub fn verify_signature(&self) -> Result<(), &'static str> {
        let d = self.digest();
        signatures::verify(self.editor, d, self.signature)
            .or_else(|_| {
                signatures::verify(
                    self.editor,
                    signatures::wallet_message(d, "sign rendition"),
                    self.signature,
                )
            })
            .map_err(|_| "BAD_RENDITION_SIGNATURE")
    }

    /// Enforce that every musician's signed grant permits the declared transform.
    /// Format transcodes (no gain, no trim) require only distribution (bit 0).
    /// Gain adjustments require bit 4 (16) and recut (bit 6 / 64).
    /// Trims require bit 2 (4) and recut (bit 6 / 64).
    pub fn check_permissions(&self, grant_flags: &[u16]) -> Result<(), &'static str> {
        if grant_flags.is_empty() {
            return Err("PERMISSION_DENIED");
        }
        let mut required: u16 = 1; // finished distribution
        if self.transform.gain_millibels != 0 {
            required |= 16 | 64;
        }
        if self.transform.head_trim_frames > 0 || self.transform.tail_trim_frames > 0 {
            required |= 4 | 64;
        }
        if grant_flags.iter().any(|&f| (f & required) != required) {
            return Err("PERMISSION_DENIED");
        }
        Ok(())
    }

    /// Sign this rendition with a raw 32-byte Ed25519 seed, verifying it matches `self.editor`.
    pub fn sign_with_seed(&mut self, seed: &[u8; 32]) -> Result<(), &'static str> {
        use ed25519_dalek::{Signer, SigningKey};
        let key = SigningKey::from_bytes(seed);
        if key.verifying_key().to_bytes() != self.editor.0 {
            return Err("WRONG_EDITOR");
        }
        let d = self.digest();
        self.signature = Fixed(key.sign(&d.0).to_bytes());
        Ok(())
    }
}
