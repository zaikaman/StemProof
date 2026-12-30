//! Deterministic differential diagnostics for stereo 48 kHz PCM16 audio.
//! Diagnostic only: NEVER weakens cryptographic pass/fail verification.

const MAX_LAG_SEARCH: i64 = 4096;
const PROBE_FRAMES: usize = 2048;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DiffKind {
    Identical,
    ExactTrimOrShift,
    SampleEdit,
    UniformGain,
    LossyOrProcessing,
    DifferentAudio,
}

impl DiffKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Identical => "identical",
            Self::ExactTrimOrShift => "exact_trim_or_shift",
            Self::SampleEdit => "sample_edit",
            Self::UniformGain => "uniform_gain",
            Self::LossyOrProcessing => "lossy_or_processing",
            Self::DifferentAudio => "different_audio",
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct AudioDiff {
    pub kind: DiffKind,
    pub expected_frames: usize,
    pub actual_frames: usize,
    pub frame_delta: i64,
    pub changed_samples: usize,
    pub max_abs_diff: u32,
    pub rms_diff: f64,
    pub snr_db: Option<f64>,
    pub estimated_gain_db: Option<f64>,
    pub clipped_samples: usize,
    pub best_lag_frames: i64,
    pub correlation: f64,
    pub first_diff_frame: Option<usize>,
    pub first_diff_channel: Option<u8>,
}

fn round2(v: f64) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    (v * 100.0).round() / 100.0
}

fn round6(v: f64) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    (v * 1_000_000.0).round() / 1_000_000.0
}

#[inline]
fn sample_at(pcm: &[u8], idx: usize) -> i32 {
    let off = idx * 2;
    i32::from(i16::from_le_bytes([pcm[off], pcm[off + 1]]))
}

/// Evaluate normalized correlation over a bounded probe window at a candidate lag
/// where `actual[f]` aligns with `expected[f + lag]`.
fn probe_score(expected: &[u8], actual: &[u8], lag: i64, start_frame: usize, step: usize) -> f64 {
    let e_frames = expected.len() / 4;
    let a_frames = actual.len() / 4;
    let mut dot = 0.0f64;
    let mut ee = 0.0f64;
    let mut aa = 0.0f64;
    let mut count = 0usize;
    let mut f = start_frame;
    while count < PROBE_FRAMES && f < a_frames {
        let ef = f as i64 + lag;
        if ef >= 0 && (ef as usize) < e_frames {
            for ch in 0..2 {
                let e = f64::from(sample_at(expected, (ef as usize) * 2 + ch));
                let a = f64::from(sample_at(actual, f * 2 + ch));
                dot += e * a;
                ee += e * e;
                aa += a * a;
            }
            count += 1;
        }
        f += step;
    }
    if ee <= 1e-6 || aa <= 1e-6 {
        return 0.0;
    }
    dot / (ee * aa).sqrt()
}

fn find_best_lag(expected: &[u8], actual: &[u8]) -> i64 {
    let e_frames = expected.len() / 4;
    let a_frames = actual.len() / 4;
    let frame_delta = e_frames as i64 - a_frames as i64;
    // Skip leading silence up to 24000 frames when probing so alignment locks on real content.
    let mut start_frame = 0usize;
    let probe_limit = a_frames.min(24_000);
    while start_frame < probe_limit {
        let s0 = sample_at(actual, start_frame * 2).abs();
        let s1 = sample_at(actual, start_frame * 2 + 1).abs();
        if s0 > 128 || s1 > 128 {
            break;
        }
        start_frame += 1;
    }
    if start_frame >= a_frames.saturating_sub(64) {
        start_frame = 0;
    }

    let mut best_lag = 0i64;
    let mut best_score = probe_score(expected, actual, 0, start_frame, 4);
    if best_score > 0.9999 {
        return 0;
    }

    // Always test exact length-derived lags (head trims and common codec priming delays).
    let mut candidates = vec![
        frame_delta,
        -frame_delta,
        -512,
        512,
        -1024,
        1024,
        -1152,
        1152,
        -312,
        312,
    ];
    candidates.sort_unstable();
    candidates.dedup();
    for lag in candidates {
        if lag.abs() <= e_frames as i64 {
            let s = probe_score(expected, actual, lag, start_frame, 4);
            if s > best_score + 1e-6 {
                best_score = s;
                best_lag = lag;
            }
        }
    }
    if best_score > 0.9999 {
        return best_lag;
    }

    // Coarse sweep over [-MAX_LAG_SEARCH, +MAX_LAG_SEARCH] in steps of 16, then refine ±16 by 1.
    let max_lag = MAX_LAG_SEARCH.min(e_frames.max(a_frames) as i64);
    let mut coarse_lag = best_lag;
    let mut coarse_score = best_score;
    let mut lag = -max_lag;
    while lag <= max_lag {
        let s = probe_score(expected, actual, lag, start_frame, 32);
        if s > coarse_score + 1e-5 {
            coarse_score = s;
            coarse_lag = lag;
        }
        lag += 16;
    }
    if coarse_lag != best_lag {
        best_lag = coarse_lag;
        best_score = probe_score(expected, actual, coarse_lag, start_frame, 4);
    }
    let refine_lo = (coarse_lag - 16).max(-max_lag);
    let refine_hi = (coarse_lag + 16).min(max_lag);
    for rlag in refine_lo..=refine_hi {
        let s = probe_score(expected, actual, rlag, start_frame, 4);
        if s > best_score + 1e-6 {
            best_score = s;
            best_lag = rlag;
        }
    }
    best_lag
}

/// Compare expected and actual canonical stereo 48 kHz PCM16 byte slices.
pub fn analyze(expected: &[u8], actual: &[u8]) -> AudioDiff {
    let expected_frames = expected.len() / 4;
    let actual_frames = actual.len() / 4;
    let frame_delta = actual_frames as i64 - expected_frames as i64;
    let overlap_samples = (expected_frames.min(actual_frames)) * 2;
    let mut changed_samples = expected_frames.abs_diff(actual_frames) * 2;
    let mut max_abs_diff = 0u32;
    let mut sum_sq_diff = 0.0f64;
    let mut sum_sq_exp = 0.0f64;
    let mut first_diff_frame = None;
    let mut first_diff_channel = None;

    for i in 0..overlap_samples {
        let e = sample_at(expected, i);
        let a = sample_at(actual, i);
        let d = a - e;
        sum_sq_exp += f64::from(e) * f64::from(e);
        if d != 0 {
            if first_diff_frame.is_none() {
                first_diff_frame = Some(i / 2);
                first_diff_channel = Some((i % 2) as u8);
            }
            changed_samples += 1;
            let ad = d.unsigned_abs();
            if ad > max_abs_diff {
                max_abs_diff = ad;
            }
            sum_sq_diff += f64::from(d) * f64::from(d);
        }
    }

    let rms_diff = if overlap_samples > 0 {
        (sum_sq_diff / (overlap_samples as f64)).sqrt()
    } else {
        0.0
    };
    let snr_db = if sum_sq_diff > 0.0 && sum_sq_exp > 0.0 {
        Some(round2(10.0 * (sum_sq_exp / sum_sq_diff).log10()))
    } else {
        None
    };

    if changed_samples == 0 {
        return AudioDiff {
            kind: DiffKind::Identical,
            expected_frames,
            actual_frames,
            frame_delta: 0,
            changed_samples: 0,
            max_abs_diff: 0,
            rms_diff: 0.0,
            snr_db: None,
            estimated_gain_db: Some(0.0),
            clipped_samples: 0,
            best_lag_frames: 0,
            correlation: 1.0,
            first_diff_frame: None,
            first_diff_channel: None,
        };
    }

    // Short-circuit pure 1-LSB / tiny edits before lag search.
    if frame_delta == 0 && changed_samples <= 64 {
        let mut aa = 0.0f64;
        let mut ea = 0.0f64;
        for i in 0..overlap_samples {
            let e = f64::from(sample_at(expected, i));
            let a = f64::from(sample_at(actual, i));
            aa += a * a;
            ea += e * a;
        }
        let corr = if sum_sq_exp > 0.0 && aa > 0.0 {
            ea / (sum_sq_exp * aa).sqrt()
        } else {
            0.0
        };
        return AudioDiff {
            kind: DiffKind::SampleEdit,
            expected_frames,
            actual_frames,
            frame_delta,
            changed_samples,
            max_abs_diff,
            rms_diff: round2(rms_diff),
            snr_db,
            estimated_gain_db: Some(0.0),
            clipped_samples: 0,
            best_lag_frames: 0,
            correlation: round6(corr),
            first_diff_frame,
            first_diff_channel,
        };
    }

    // Lag-aligned comparison for trims, priming shifts, uniform gain, and lossy codecs.
    let best_lag_frames = find_best_lag(expected, actual);
    let mut shifted_diff_samples = 0usize;
    let mut shifted_count = 0usize;
    let mut ee = 0.0f64;
    let mut aa = 0.0f64;
    let mut ea = 0.0f64;
    let mut unclipped_ee = 0.0f64;
    let mut unclipped_ea = 0.0f64;
    let mut clipped_samples = 0usize;

    for f in 0..actual_frames {
        let ef = f as i64 + best_lag_frames;
        if ef < 0 || (ef as usize) >= expected_frames {
            continue;
        }
        for ch in 0..2 {
            let e = sample_at(expected, (ef as usize) * 2 + ch);
            let a = sample_at(actual, f * 2 + ch);
            if a != e {
                shifted_diff_samples += 1;
            }
            let ef64 = f64::from(e);
            let af64 = f64::from(a);
            ee += ef64 * ef64;
            aa += af64 * af64;
            ea += ef64 * af64;
            if a == 32_767 || a == -32_768 {
                if e.abs() > 0 && a.signum() == e.signum() {
                    clipped_samples += 1;
                }
            } else {
                unclipped_ee += ef64 * ef64;
                unclipped_ea += ef64 * af64;
            }
            shifted_count += 1;
        }
    }

    let corr = if ee > 0.0 && aa > 0.0 {
        ea / (ee * aa).sqrt()
    } else {
        0.0
    };
    let gain_linear = if unclipped_ee > 0.0 && unclipped_ea > 0.0 {
        unclipped_ea / unclipped_ee
    } else if ee > 0.0 && ea > 0.0 {
        ea / ee
    } else {
        0.0
    };
    let estimated_gain_db = if gain_linear > 0.0 {
        Some(round2(20.0 * gain_linear.log10()))
    } else {
        None
    };

    // Residual energy against uniform gain (excluding hard-clipped samples so +6 dB is identified accurately).
    let mut resid_sq = 0.0f64;
    let mut fit_ee = 0.0f64;
    if gain_linear > 0.0 {
        for f in 0..actual_frames {
            let ef = f as i64 + best_lag_frames;
            if ef < 0 || (ef as usize) >= expected_frames {
                continue;
            }
            for ch in 0..2 {
                let e = sample_at(expected, (ef as usize) * 2 + ch);
                let a = sample_at(actual, f * 2 + ch);
                if a == 32_767 || a == -32_768 {
                    continue;
                }
                let ef64 = f64::from(e);
                let r = f64::from(a) - gain_linear * ef64;
                resid_sq += r * r;
                fit_ee += (gain_linear * ef64) * (gain_linear * ef64);
            }
        }
    }
    let gain_snr_db = if resid_sq > 0.0 && fit_ee > 0.0 {
        10.0 * (fit_ee / resid_sq).log10()
    } else if resid_sq == 0.0 && fit_ee > 0.0 {
        f64::INFINITY
    } else {
        0.0
    };

    let kind = if shifted_count > 0 && shifted_diff_samples == 0 && frame_delta != 0 {
        DiffKind::ExactTrimOrShift
    } else if let Some(gdb) = estimated_gain_db
        && gdb.abs() >= 0.05
        && gain_snr_db >= 40.0
        && (corr >= 0.99 || clipped_samples > 0)
    {
        DiffKind::UniformGain
    } else if corr >= 0.95 {
        DiffKind::LossyOrProcessing
    } else {
        DiffKind::DifferentAudio
    };

    AudioDiff {
        kind,
        expected_frames,
        actual_frames,
        frame_delta,
        changed_samples,
        max_abs_diff,
        rms_diff: round2(rms_diff),
        snr_db,
        estimated_gain_db,
        clipped_samples,
        best_lag_frames,
        correlation: round6(corr),
        first_diff_frame,
        first_diff_channel,
    }
}
