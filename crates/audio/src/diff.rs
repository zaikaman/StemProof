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

/// Compare expected and actual canonical stereo 48 kHz PCM16 byte slices.
pub fn analyze(expected: &[u8], actual: &[u8]) -> AudioDiff {
    analyze_streaming(expected.len() / 4, actual, |from, to, emit| {
        for f in from..to {
            let off = f * 4;
            let l = i16::from_le_bytes([expected[off], expected[off + 1]]);
            let r = i16::from_le_bytes([expected[off + 2], expected[off + 3]]);
            emit([l, r])?;
        }
        Ok(())
    })
    .expect("in-memory slice render cannot fail")
}

fn find_start_frame(actual: &[u8], a_frames: usize) -> usize {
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
        0
    } else {
        start_frame
    }
}

fn lag_overlap_bounds(
    e_frames: usize,
    a_frames: usize,
    lag: i64,
    start_frame: usize,
    step: usize,
) -> Option<(usize, usize, usize)> {
    if a_frames <= start_frame || e_frames == 0 {
        return None;
    }
    let step_i = step as i64;
    let f0 = if start_frame as i64 + lag >= 0 {
        start_frame
    } else {
        let need = -(start_frame as i64 + lag);
        let k0 = (need + step_i - 1) / step_i;
        let f = start_frame as i64 + k0 * step_i;
        if f >= a_frames as i64 {
            return None;
        }
        f as usize
    };
    let ef0 = f0 as i64 + lag;
    if ef0 < 0 || ef0 >= e_frames as i64 {
        return None;
    }
    let max_k_by_a = (a_frames - 1 - f0) / step;
    let max_k_by_e = (e_frames - 1 - ef0 as usize) / step;
    let count = PROBE_FRAMES.min(max_k_by_a + 1).min(max_k_by_e + 1);
    if count == 0 {
        return None;
    }
    let last_ef = ef0 as usize + (count - 1) * step;
    Some((f0, ef0 as usize, last_ef + 1))
}

struct ProbeCtx<'a> {
    actual: &'a [u8],
    start_frame: usize,
    e_frames: usize,
    a_frames: usize,
}

fn probe_score_indexed(
    ctx: &ProbeCtx<'_>,
    lag: i64,
    step: usize,
    lookup: impl Fn(usize) -> [i16; 2],
) -> f64 {
    let mut dot = 0.0f64;
    let mut ee = 0.0f64;
    let mut aa = 0.0f64;
    let mut count = 0usize;
    let mut f = ctx.start_frame;
    while count < PROBE_FRAMES && f < ctx.a_frames {
        let ef = f as i64 + lag;
        if ef >= 0 && (ef as usize) < ctx.e_frames {
            let pair = lookup(ef as usize);
            for (ch, &es) in pair.iter().enumerate() {
                let e = f64::from(es);
                let a = f64::from(sample_at(ctx.actual, f * 2 + ch));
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

fn probe_score_streaming<F>(
    ctx: &ProbeCtx<'_>,
    lag: i64,
    step: usize,
    render_range: &mut F,
) -> Result<f64, &'static str>
where
    F: FnMut(
        usize,
        usize,
        &mut dyn FnMut([i16; 2]) -> Result<(), &'static str>,
    ) -> Result<(), &'static str>,
{
    let Some((f0, ef0, ef_end)) =
        lag_overlap_bounds(ctx.e_frames, ctx.a_frames, lag, ctx.start_frame, step)
    else {
        return Ok(0.0);
    };
    let mut dot = 0.0f64;
    let mut ee = 0.0f64;
    let mut aa = 0.0f64;
    let mut offset = 0usize;
    let mut count = 0usize;
    render_range(ef0, ef_end, &mut |pair| {
        if offset.is_multiple_of(step) && count < PROBE_FRAMES {
            let f = f0 + offset;
            for (ch, &es) in pair.iter().enumerate() {
                let e = f64::from(es);
                let a = f64::from(sample_at(ctx.actual, f * 2 + ch));
                dot += e * a;
                ee += e * e;
                aa += a * a;
            }
            count += 1;
        }
        offset += 1;
        Ok(())
    })?;
    if ee <= 1e-6 || aa <= 1e-6 {
        return Ok(0.0);
    }
    Ok(dot / (ee * aa).sqrt())
}

/// Streaming variant of `analyze` that produces identical `AudioDiff` diagnostics
/// using bounded scratch memory (~52 KiB max) instead of allocating the full expected PCM buffer.
pub fn analyze_streaming<F>(
    expected_frames: usize,
    actual: &[u8],
    mut render_range: F,
) -> Result<AudioDiff, &'static str>
where
    F: FnMut(
        usize,
        usize,
        &mut dyn FnMut([i16; 2]) -> Result<(), &'static str>,
    ) -> Result<(), &'static str>,
{
    let actual_frames = actual.len() / 4;
    let frame_delta = actual_frames as i64 - expected_frames as i64;
    let overlap_frames = expected_frames.min(actual_frames);
    let overlap_samples = overlap_frames * 2;
    let start_frame = find_start_frame(actual, actual_frames);
    let probe_ctx = ProbeCtx {
        actual,
        start_frame,
        e_frames: expected_frames,
        a_frames: actual_frames,
    };
    let max_lag = MAX_LAG_SEARCH.min(expected_frames.max(actual_frames) as i64);

    // Compute exact sparse grid covering every coarse sweep probe frame (at most ~18 KiB).
    let coarse_origin = start_frame as i64 - max_lag;
    let coarse_lo = if coarse_origin >= 0 {
        coarse_origin as usize
    } else {
        let shift = (-coarse_origin + 15) / 16;
        (coarse_origin + shift * 16) as usize
    };
    let coarse_hi = expected_frames
        .saturating_sub(1)
        .min((start_frame as i64 + (PROBE_FRAMES as i64 - 1) * 32 + max_lag).max(0) as usize);
    let have_coarse = expected_frames > 0 && coarse_lo <= coarse_hi;
    let coarse_cap = if have_coarse {
        (coarse_hi - coarse_lo) / 16 + 1
    } else {
        0
    };
    let mut coarse_probe = Vec::with_capacity(coarse_cap);

    // Capture the lag-0 probe samples (at most ~8 KiB) during Pass 1.
    let zero_end = if actual_frames > start_frame && expected_frames > 0 {
        expected_frames.min(start_frame + (PROBE_FRAMES - 1) * 4 + 1)
    } else {
        0
    };
    let mut zero_dot = 0.0f64;
    let mut zero_ee = 0.0f64;
    let mut zero_aa = 0.0f64;
    let mut zero_count = 0usize;

    let mut changed_samples = expected_frames.abs_diff(actual_frames) * 2;
    let mut max_abs_diff = 0u32;
    let mut sum_sq_diff = 0.0f64;
    let mut sum_sq_exp = 0.0f64;
    let mut sum_sq_act = 0.0f64;
    let mut sum_ea = 0.0f64;
    let mut first_diff_frame = None;
    let mut first_diff_channel = None;

    let pass1_end = if have_coarse {
        expected_frames.min(overlap_frames.max(coarse_hi + 1))
    } else {
        overlap_frames
    };
    let mut f = 0usize;
    render_range(0, pass1_end, &mut |pair| {
        if f < overlap_frames {
            for (ch, &es) in pair.iter().enumerate() {
                let e = i32::from(es);
                let sample_idx = f * 2 + ch;
                let a = sample_at(actual, sample_idx);
                let d = a - e;
                let ef64 = f64::from(e);
                let af64 = f64::from(a);
                sum_sq_exp += ef64 * ef64;
                sum_sq_act += af64 * af64;
                sum_ea += ef64 * af64;
                if d != 0 {
                    if first_diff_frame.is_none() {
                        first_diff_frame = Some(f);
                        first_diff_channel = Some(ch as u8);
                    }
                    changed_samples += 1;
                    let ad = d.unsigned_abs();
                    if ad > max_abs_diff {
                        max_abs_diff = ad;
                    }
                    sum_sq_diff += f64::from(d) * f64::from(d);
                }
            }
        }
        if f >= start_frame
            && f < zero_end
            && zero_count < PROBE_FRAMES
            && (f - start_frame).is_multiple_of(4)
        {
            for (ch, &es) in pair.iter().enumerate() {
                let e = f64::from(es);
                let a = f64::from(sample_at(actual, f * 2 + ch));
                zero_dot += e * a;
                zero_ee += e * e;
                zero_aa += a * a;
            }
            zero_count += 1;
        }
        if have_coarse && f >= coarse_lo && f <= coarse_hi && (f - coarse_lo).is_multiple_of(16) {
            coarse_probe.push(pair);
        }
        f += 1;
        Ok(())
    })?;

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
        return Ok(AudioDiff {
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
        });
    }

    if frame_delta == 0 && changed_samples <= 64 {
        let corr = if sum_sq_exp > 0.0 && sum_sq_act > 0.0 {
            sum_ea / (sum_sq_exp * sum_sq_act).sqrt()
        } else {
            0.0
        };
        return Ok(AudioDiff {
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
        });
    }

    // Lag search matching find_best_lag using only the sparse coarse grid and a <= 33 KiB fine window.
    let mut best_lag = 0i64;
    let mut best_score = if zero_ee <= 1e-6 || zero_aa <= 1e-6 {
        0.0
    } else {
        zero_dot / (zero_ee * zero_aa).sqrt()
    };
    if best_score <= 0.9999 {
        let length_delta = expected_frames as i64 - actual_frames as i64;
        let mut candidates = vec![
            length_delta,
            -length_delta,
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
            if lag != 0 && lag.abs() <= expected_frames as i64 {
                let s = probe_score_streaming(&probe_ctx, lag, 4, &mut render_range)?;
                if s > best_score + 1e-6 {
                    best_score = s;
                    best_lag = lag;
                }
            }
        }
    }

    if best_score <= 0.9999 {
        let mut coarse_lag = best_lag;
        let mut coarse_score = best_score;
        let mut lag = -max_lag;
        while lag <= max_lag {
            let s = if have_coarse {
                probe_score_indexed(&probe_ctx, lag, 32, |ef| {
                    coarse_probe[(ef - coarse_lo) / 16]
                })
            } else {
                0.0
            };
            if s > coarse_score + 1e-5 {
                coarse_score = s;
                coarse_lag = lag;
            }
            lag += 16;
        }
        drop(coarse_probe);
        if coarse_lag != best_lag {
            best_lag = coarse_lag;
            best_score = probe_score_streaming(&probe_ctx, coarse_lag, 4, &mut render_range)?;
        }
        let refine_lo = (coarse_lag - 16).max(-max_lag);
        let refine_hi = (coarse_lag + 16).min(max_lag);
        let mut win_lo = usize::MAX;
        let mut win_hi = 0usize;
        for rlag in refine_lo..=refine_hi {
            if let Some((_, ef0, ef_end)) =
                lag_overlap_bounds(expected_frames, actual_frames, rlag, start_frame, 4)
            {
                win_lo = win_lo.min(ef0);
                win_hi = win_hi.max(ef_end);
            }
        }
        if win_lo < win_hi {
            let mut win = Vec::with_capacity(win_hi - win_lo);
            render_range(win_lo, win_hi, &mut |pair| {
                win.push(pair);
                Ok(())
            })?;
            for rlag in refine_lo..=refine_hi {
                let s = probe_score_indexed(&probe_ctx, rlag, 4, |ef| win[ef - win_lo]);
                if s > best_score + 1e-6 {
                    best_score = s;
                    best_lag = rlag;
                }
            }
        }
    } else {
        drop(coarse_probe);
    }

    let best_lag_frames = best_lag;
    let f_start = ((-best_lag_frames).max(0) as usize).min(actual_frames);
    let f_end = ((expected_frames as i64 - best_lag_frames).max(0) as usize)
        .min(actual_frames)
        .max(f_start);
    let ef_start = (f_start as i64 + best_lag_frames) as usize;
    let ef_end = (f_end as i64 + best_lag_frames) as usize;

    let mut shifted_diff_samples = 0usize;
    let mut shifted_count = 0usize;
    let mut ee = 0.0f64;
    let mut aa = 0.0f64;
    let mut ea = 0.0f64;
    let mut unclipped_ee = 0.0f64;
    let mut unclipped_ea = 0.0f64;
    let mut clipped_samples = 0usize;

    if ef_start < ef_end {
        let mut af = f_start;
        render_range(ef_start, ef_end, &mut |pair| {
            for (ch, &es) in pair.iter().enumerate() {
                let e = i32::from(es);
                let a = sample_at(actual, af * 2 + ch);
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
            af += 1;
            Ok(())
        })?;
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

    let mut resid_sq = 0.0f64;
    let mut fit_ee = 0.0f64;
    if gain_linear > 0.0 && ef_start < ef_end {
        let mut af = f_start;
        render_range(ef_start, ef_end, &mut |pair| {
            for (ch, &es) in pair.iter().enumerate() {
                let e = i32::from(es);
                let a = sample_at(actual, af * 2 + ch);
                if a == 32_767 || a == -32_768 {
                    continue;
                }
                let ef64 = f64::from(e);
                let r = f64::from(a) - gain_linear * ef64;
                resid_sq += r * r;
                fit_ee += (gain_linear * ef64) * (gain_linear * ef64);
            }
            af += 1;
            Ok(())
        })?;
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

    Ok(AudioDiff {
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
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ref_probe(expected: &[u8], actual: &[u8], lag: i64, start: usize, step: usize) -> f64 {
        let e_frames = expected.len() / 4;
        let a_frames = actual.len() / 4;
        let (mut dot, mut ee, mut aa, mut count, mut f) = (0.0, 0.0, 0.0, 0usize, start);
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
            0.0
        } else {
            dot / (ee * aa).sqrt()
        }
    }

    fn ref_analyze(expected: &[u8], actual: &[u8]) -> AudioDiff {
        let e_frames = expected.len() / 4;
        let a_frames = actual.len() / 4;
        let frame_delta = a_frames as i64 - e_frames as i64;
        let overlap = e_frames.min(a_frames) * 2;
        let mut changed = e_frames.abs_diff(a_frames) * 2;
        let (mut max_d, mut ssd, mut sse) = (0u32, 0.0, 0.0);
        let (mut fdf, mut fdc) = (None, None);
        for i in 0..overlap {
            let (e, a) = (sample_at(expected, i), sample_at(actual, i));
            let d = a - e;
            sse += f64::from(e) * f64::from(e);
            if d != 0 {
                if fdf.is_none() {
                    fdf = Some(i / 2);
                    fdc = Some((i % 2) as u8);
                }
                changed += 1;
                max_d = max_d.max(d.unsigned_abs());
                ssd += f64::from(d) * f64::from(d);
            }
        }
        let rms = if overlap > 0 {
            (ssd / overlap as f64).sqrt()
        } else {
            0.0
        };
        let snr = (ssd > 0.0 && sse > 0.0).then(|| round2(10.0 * (sse / ssd).log10()));
        if changed == 0 {
            return AudioDiff {
                kind: DiffKind::Identical,
                expected_frames: e_frames,
                actual_frames: a_frames,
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
        if frame_delta == 0 && changed <= 64 {
            let (mut aa, mut ea) = (0.0, 0.0);
            for i in 0..overlap {
                let (e, a) = (
                    f64::from(sample_at(expected, i)),
                    f64::from(sample_at(actual, i)),
                );
                aa += a * a;
                ea += e * a;
            }
            let corr = if sse > 0.0 && aa > 0.0 {
                ea / (sse * aa).sqrt()
            } else {
                0.0
            };
            return AudioDiff {
                kind: DiffKind::SampleEdit,
                expected_frames: e_frames,
                actual_frames: a_frames,
                frame_delta,
                changed_samples: changed,
                max_abs_diff: max_d,
                rms_diff: round2(rms),
                snr_db: snr,
                estimated_gain_db: Some(0.0),
                clipped_samples: 0,
                best_lag_frames: 0,
                correlation: round6(corr),
                first_diff_frame: fdf,
                first_diff_channel: fdc,
            };
        }
        let start = find_start_frame(actual, a_frames);
        let mut best_lag = 0i64;
        let mut best_score = ref_probe(expected, actual, 0, start, 4);
        if best_score <= 0.9999 {
            let dlen = e_frames as i64 - a_frames as i64;
            let mut cands = vec![dlen, -dlen, -512, 512, -1024, 1024, -1152, 1152, -312, 312];
            cands.sort_unstable();
            cands.dedup();
            for lag in cands {
                if lag.abs() <= e_frames as i64 {
                    let s = ref_probe(expected, actual, lag, start, 4);
                    if s > best_score + 1e-6 {
                        best_score = s;
                        best_lag = lag;
                    }
                }
            }
        }
        if best_score <= 0.9999 {
            let max_lag = MAX_LAG_SEARCH.min(e_frames.max(a_frames) as i64);
            let (mut cl, mut cs, mut lag) = (best_lag, best_score, -max_lag);
            while lag <= max_lag {
                let s = ref_probe(expected, actual, lag, start, 32);
                if s > cs + 1e-5 {
                    cs = s;
                    cl = lag;
                }
                lag += 16;
            }
            if cl != best_lag {
                best_lag = cl;
                best_score = ref_probe(expected, actual, cl, start, 4);
            }
            for rlag in (cl - 16).max(-max_lag)..=(cl + 16).min(max_lag) {
                let s = ref_probe(expected, actual, rlag, start, 4);
                if s > best_score + 1e-6 {
                    best_score = s;
                    best_lag = rlag;
                }
            }
        }
        let (mut sdiff, mut scount) = (0usize, 0usize);
        let (mut ee, mut aa, mut ea, mut uee, mut uea, mut clip) =
            (0.0, 0.0, 0.0, 0.0, 0.0, 0usize);
        for f in 0..a_frames {
            let ef = f as i64 + best_lag;
            if ef < 0 || (ef as usize) >= e_frames {
                continue;
            }
            for ch in 0..2 {
                let e = sample_at(expected, (ef as usize) * 2 + ch);
                let a = sample_at(actual, f * 2 + ch);
                if a != e {
                    sdiff += 1;
                }
                let (ef64, af64) = (f64::from(e), f64::from(a));
                ee += ef64 * ef64;
                aa += af64 * af64;
                ea += ef64 * af64;
                if a == 32_767 || a == -32_768 {
                    if e.abs() > 0 && a.signum() == e.signum() {
                        clip += 1;
                    }
                } else {
                    uee += ef64 * ef64;
                    uea += ef64 * af64;
                }
                scount += 1;
            }
        }
        let corr = if ee > 0.0 && aa > 0.0 {
            ea / (ee * aa).sqrt()
        } else {
            0.0
        };
        let g = if uee > 0.0 && uea > 0.0 {
            uea / uee
        } else if ee > 0.0 && ea > 0.0 {
            ea / ee
        } else {
            0.0
        };
        let gdb = (g > 0.0).then(|| round2(20.0 * g.log10()));
        let (mut rsq, mut fee) = (0.0, 0.0);
        if g > 0.0 {
            for f in 0..a_frames {
                let ef = f as i64 + best_lag;
                if ef < 0 || (ef as usize) >= e_frames {
                    continue;
                }
                for ch in 0..2 {
                    let e = sample_at(expected, (ef as usize) * 2 + ch);
                    let a = sample_at(actual, f * 2 + ch);
                    if a == 32_767 || a == -32_768 {
                        continue;
                    }
                    let ef64 = f64::from(e);
                    let r = f64::from(a) - g * ef64;
                    rsq += r * r;
                    fee += (g * ef64) * (g * ef64);
                }
            }
        }
        let gsnr = if rsq > 0.0 && fee > 0.0 {
            10.0 * (fee / rsq).log10()
        } else if rsq == 0.0 && fee > 0.0 {
            f64::INFINITY
        } else {
            0.0
        };
        let kind = if scount > 0 && sdiff == 0 && frame_delta != 0 {
            DiffKind::ExactTrimOrShift
        } else if let Some(v) = gdb
            && v.abs() >= 0.05
            && gsnr >= 40.0
            && (corr >= 0.99 || clip > 0)
        {
            DiffKind::UniformGain
        } else if corr >= 0.95 {
            DiffKind::LossyOrProcessing
        } else {
            DiffKind::DifferentAudio
        };
        AudioDiff {
            kind,
            expected_frames: e_frames,
            actual_frames: a_frames,
            frame_delta,
            changed_samples: changed,
            max_abs_diff: max_d,
            rms_diff: round2(rms),
            snr_db: snr,
            estimated_gain_db: gdb,
            clipped_samples: clip,
            best_lag_frames: best_lag,
            correlation: round6(corr),
            first_diff_frame: fdf,
            first_diff_channel: fdc,
        }
    }

    fn synth(frames: usize, lead_silence: usize) -> Vec<u8> {
        let mut out = vec![0u8; frames * 4];
        for f in lead_silence..frames {
            let t = f as f64 / 48_000.0;
            let l = ((0.4 * (t * 220.0 * std::f64::consts::TAU).sin()
                + 0.2 * (t * 523.0 * std::f64::consts::TAU).sin())
                * 32_767.0)
                .round() as i16;
            let r = ((0.4 * (t * 330.0 * std::f64::consts::TAU).sin()
                + 0.2 * (t * 659.0 * std::f64::consts::TAU).sin())
                * 32_767.0)
                .round() as i16;
            out[f * 4..f * 4 + 2].copy_from_slice(&l.to_le_bytes());
            out[f * 4 + 2..f * 4 + 4].copy_from_slice(&r.to_le_bytes());
        }
        out
    }

    #[test]
    fn streaming_diff_matches_reference_across_all_kinds_and_lags() {
        let base = synth(20_000, 0);
        let mut flip = base.clone();
        flip[400] ^= 1;
        let head = base[480 * 4..].to_vec();
        let tail = base[..base.len() - 400].to_vec();
        let mut shifted_pos = vec![0u8; 777 * 4];
        shifted_pos.extend_from_slice(&base[..base.len() - 777 * 4]);
        let mut shifted_neg = base[777 * 4..].to_vec();
        shifted_neg.extend(vec![0u8; 777 * 4]);
        let gain_fn = |pcm: &[u8], db: f64| -> Vec<u8> {
            let k = 10f64.powf(db / 20.0);
            pcm.chunks_exact(2)
                .flat_map(|c| {
                    ((f64::from(i16::from_le_bytes([c[0], c[1]])) * k)
                        .round()
                        .clamp(-32768.0, 32767.0) as i16)
                        .to_le_bytes()
                })
                .collect()
        };
        let mut noisy = base.clone();
        for (i, c) in noisy.chunks_exact_mut(2).enumerate() {
            let s = i32::from(i16::from_le_bytes([c[0], c[1]]));
            let n = ((i.wrapping_mul(1103515245).wrapping_add(12345) >> 16) % 501) as i32 - 250;
            c.copy_from_slice(&((s + n).clamp(-32768, 32767) as i16).to_le_bytes());
        }
        let inv: Vec<u8> = base.iter().map(|b| !b).collect();
        let short_base = synth(1_503, 0);
        let short_shift = [
            vec![0u8; 37 * 4],
            short_base[..short_base.len() - 37 * 4].to_vec(),
        ]
        .concat();
        let short_coarse = synth(1_503, 200);
        let mut short_coarse_shift = short_coarse[137 * 4..].to_vec();
        short_coarse_shift.extend(vec![0u8; 137 * 4]);
        let lead_base = synth(12_000, 100);
        let lead_shift = [
            vec![0u8; 25 * 4],
            lead_base[..lead_base.len() - 25 * 4].to_vec(),
        ]
        .concat();

        for (name, exp, act) in [
            ("identical", base.as_slice(), base.as_slice()),
            ("flip", base.as_slice(), flip.as_slice()),
            ("head", base.as_slice(), head.as_slice()),
            ("tail", base.as_slice(), tail.as_slice()),
            ("shift_pos", base.as_slice(), shifted_pos.as_slice()),
            ("shift_neg", base.as_slice(), shifted_neg.as_slice()),
            ("gain_0_5", base.as_slice(), &gain_fn(&base, 0.5)),
            ("gain_6_clip", base.as_slice(), &gain_fn(&base, 6.0)),
            ("lossy", base.as_slice(), noisy.as_slice()),
            ("different", base.as_slice(), inv.as_slice()),
            ("short_shift", short_base.as_slice(), short_shift.as_slice()),
            (
                "short_coarse_neg_lag",
                short_coarse.as_slice(),
                short_coarse_shift.as_slice(),
            ),
            (
                "lead_silence_pos_lag",
                lead_base.as_slice(),
                lead_shift.as_slice(),
            ),
            ("empty_exp", &[], &[0u8; 64]),
            ("empty_act", &[0u8; 64], &[]),
        ] {
            assert_eq!(
                analyze(exp, act),
                ref_analyze(exp, act),
                "mismatch on case {name}"
            );
        }
    }
}
