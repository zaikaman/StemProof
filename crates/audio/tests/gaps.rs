use stemproof_audio::{
    arrangement::{Arrangement, Clip, MAX_SOURCE_BYTES, PAN, Source, Track, UNITY},
    pcm::{MAX, mono},
    recipe::{Recipe, Track as RecipeTrack},
    render::{MixMismatch, render, verify_mix},
};

fn clip(to: u32) -> Clip {
    Clip {
        source: 0,
        track: 0,
        from: 0,
        to,
        start: 0,
        fade_in: 0,
        fade_out: 0,
    }
}

#[test]
fn arrangement_rejects_out_of_range_recipes_and_sources() {
    assert_eq!(Source::new(&[0, 0], 3).err(), Some("CHANNELS"));
    let mut a = Arrangement {
        kind: 2,
        frames: 1,
        sources: 1,
        tracks: vec![Track {
            gain: UNITY,
            pan: 0,
            mute: false,
        }],
        clips: vec![clip(1)],
    };
    assert_eq!(a.encode().err(), Some("ARRANGEMENT_RANGE"));
    a.kind = 0;
    a.tracks[0].gain = 2 * UNITY + 1;
    assert_eq!(a.encode().err(), Some("TRACK_RANGE"));
    a.tracks[0].gain = UNITY;
    a.tracks[0].pan = PAN + 1;
    assert_eq!(a.encode().err(), Some("TRACK_RANGE"));
    a.tracks[0].pan = 0;
    a.frames = MAX as u32;
    a.clips = (0..33).map(|_| clip(MAX as u32)).collect();
    assert_eq!(a.encode().err(), Some("RENDER_LIMIT"));

    assert_eq!(Arrangement::parse(&[]).err(), Some("RECIPE_VERSION"));
    let mut b = Arrangement {
        kind: 0,
        frames: 1,
        sources: 1,
        tracks: vec![Track {
            gain: UNITY,
            pan: 0,
            mute: false,
        }],
        clips: vec![clip(1)],
    }
    .encode()
    .unwrap();
    b[0] = 4;
    assert_eq!(Arrangement::parse(&b).err(), Some("RECIPE_VERSION"));
    b[0] = 2;
    b[16] = 2;
    assert_eq!(Arrangement::parse(&b).err(), Some("MUTE"));
}

#[test]
fn stream_enforces_source_counts_limits_and_muted_tracks() {
    let mut a = Arrangement {
        kind: 0,
        frames: 1,
        sources: 1,
        tracks: vec![Track {
            gain: UNITY,
            pan: 0,
            mute: false,
        }],
        clips: vec![clip(1)],
    };
    assert_eq!(a.required_flags(&[]).err(), Some("SOURCE_COUNT"));
    let source = Source::new(&[0, 0], 1).unwrap();
    assert_eq!(a.stream(&[], |_| Ok(())).err(), Some("SOURCE_COUNT"));

    a.tracks[0].mute = true;
    let mut calls = 0;
    let clipped = a
        .stream(&[source], |pair| {
            calls += 1;
            assert_eq!(pair, [0, 0]);
            Ok(())
        })
        .unwrap();
    assert_eq!(clipped, 0);
    assert_eq!(calls, 1);

    // Twelve maximum-length mono sources exceed the 128 MiB aggregate budget.
    let big = vec![0u8; MAX * 2];
    assert!(big.len() * 12 > MAX_SOURCE_BYTES);
    let source = Source::new(&big, 1).unwrap();
    let mut wide = Arrangement {
        kind: 0,
        frames: 1,
        sources: 12,
        tracks: vec![Track {
            gain: UNITY,
            pan: 0,
            mute: true,
        }],
        clips: (0..12)
            .map(|i| Clip {
                source: i,
                track: 0,
                from: 0,
                to: 1,
                start: 0,
                fade_in: 0,
                fade_out: 0,
            })
            .collect(),
    };
    let sources = [source; 12];
    assert_eq!(
        wide.stream(&sources, |_| Ok(())).err(),
        Some("SOURCE_LIMIT")
    );
    wide.sources = 1;
    wide.clips = vec![clip(1)];
    assert!(wide.stream(&[source], |_| Ok(())).is_ok());
}

fn recipe() -> Recipe {
    let muted = RecipeTrack {
        from: 0,
        to: 2,
        start: 0,
        gain: 0,
        mute: true,
    };
    Recipe {
        kind: 0,
        frames: 2,
        tracks: [
            RecipeTrack {
                from: 0,
                to: 2,
                start: 0,
                gain: 65536,
                mute: false,
            },
            muted,
            muted,
        ],
    }
}

#[test]
fn recipe_parses_kind_one_and_rejects_kind_two_with_version_error() {
    let mut one = recipe();
    one.kind = 1;
    let encoded = one.encode();
    assert_eq!(Recipe::parse(&encoded).unwrap(), one);
    let mut two = encoded;
    two[1] = 2;
    assert_eq!(Recipe::parse(&two).err(), Some("RECIPE_VERSION"));
}

#[test]
fn mix_verification_reports_channel_and_tail_mismatches() {
    let data = [1u8, 0, 2, 0];
    let source = mono(&data, 48000, 1).unwrap();
    let r = recipe();
    let pcm = render([source; 3], &r).unwrap();
    assert_eq!(pcm.len(), 8);
    verify_mix([source; 3], &r, &pcm).unwrap();

    let mut left = pcm.clone();
    left[0] ^= 1;
    assert_eq!(
        verify_mix([source; 3], &r, &left),
        Err(MixMismatch::Sample(0, 0))
    );
    let mut right = pcm.clone();
    right[2] ^= 1;
    assert_eq!(
        verify_mix([source; 3], &r, &right),
        Err(MixMismatch::Sample(0, 1))
    );
    let mut second_left = pcm.clone();
    second_left[4] ^= 1;
    assert_eq!(
        verify_mix([source; 3], &r, &second_left),
        Err(MixMismatch::Sample(1, 0))
    );
    let mut second_right = pcm.clone();
    second_right[6] ^= 1;
    assert_eq!(
        verify_mix([source; 3], &r, &second_right),
        Err(MixMismatch::Sample(1, 1))
    );

    let mut short = pcm[..5].to_vec();
    short[4] ^= 1;
    assert_eq!(
        verify_mix([source; 3], &r, &short),
        Err(MixMismatch::Sample(1, 0))
    );
    let short = pcm[..5].to_vec();
    assert_eq!(
        verify_mix([source; 3], &r, &short),
        Err(MixMismatch::Sample(1, 0))
    );
    let partial = pcm[..6].to_vec();
    assert_eq!(
        verify_mix([source; 3], &r, &partial),
        Err(MixMismatch::Sample(1, 1))
    );
    let mut partial_left = partial.clone();
    partial_left[5] ^= 1;
    assert_eq!(
        verify_mix([source; 3], &r, &partial_left),
        Err(MixMismatch::Sample(1, 0))
    );
    let mut partial_right = pcm[..7].to_vec();
    partial_right[6] ^= 1;
    assert_eq!(
        verify_mix([source; 3], &r, &partial_right),
        Err(MixMismatch::Sample(1, 1))
    );
    let mut long = pcm.clone();
    long.extend([0, 0, 0, 0]);
    assert_eq!(
        verify_mix([source; 3], &r, &long),
        Err(MixMismatch::Sample(2, 0))
    );

    let mut late = recipe();
    late.tracks[0].from = 1;
    late.tracks[0].to = 2;
    late.tracks[0].start = 1;
    let late_pcm = render([source; 3], &late).unwrap();
    verify_mix([source; 3], &late, &late_pcm).unwrap();

    let mut offset = recipe();
    offset.frames = 3;
    offset.tracks[0].from = 1;
    offset.tracks[0].to = 2;
    let offset_source = mono(&[1, 0, 2, 0, 3, 0], 48000, 1).unwrap();
    let offset_pcm = render([offset_source; 3], &offset).unwrap();
    verify_mix([offset_source; 3], &offset, &offset_pcm).unwrap();

    let mut invalid = recipe();
    invalid.kind = 2;
    assert_eq!(invalid.validate([2; 3]), Err("RECIPE_RANGE"));
    assert_eq!(
        verify_mix([source; 3], &invalid, &pcm),
        Err(MixMismatch::Recipe("RECIPE_RANGE"))
    );
    assert_eq!(mono(&[0, 0], 48000, 1).unwrap().sample(1), None);
}
