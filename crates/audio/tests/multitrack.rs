use stemproof_audio::arrangement::*;

fn mix() -> Arrangement {
    Arrangement {
        kind: 0,
        frames: 1025,
        sources: 1,
        tracks: vec![Track {
            gain: UNITY,
            pan: 0,
            mute: false,
        }],
        clips: vec![Clip {
            source: 0,
            track: 0,
            from: 0,
            to: 2,
            start: 1023,
            fade_in: 0,
            fade_out: 0,
        }],
    }
}

#[test]
fn stereo_crosses_block_boundary_without_folding() {
    let data = [1, 0, 2, 0, 3, 0, 4, 0];
    let source = Source::new(&data, 2).unwrap();
    let mut a = mix();
    assert_eq!(Arrangement::parse(&a.encode().unwrap()).unwrap(), a);
    let (pcm, clipped) = a.render(&[source]).unwrap();
    assert_eq!(clipped, 0);
    assert!(pcm[..4092].iter().all(|x| *x == 0));
    assert_eq!(pcm[4092..], data);
    a.tracks[0].pan = PAN;
    assert_eq!(
        a.render(&[source]).unwrap().0[4092..],
        [0, 0, 2, 0, 0, 0, 4, 0]
    );
}

#[test]
fn layering_requires_reuse_and_clips_once_per_frame() {
    let mut a = mix();
    a.clips.push(a.clips[0]);
    assert_eq!(a.required_flags(&[2]).unwrap(), [REUSE | 8]);
    let (pcm, clipped) = a
        .render(&[Source::new(&[0, 64, 0, 128], 1).unwrap()])
        .unwrap();
    assert_eq!(clipped, 2);
    assert_eq!(pcm[4092..], [255, 127, 255, 127, 0, 128, 0, 128]);
}

#[test]
fn invalid_sizes_and_references_fail_closed() {
    let mut a = mix();
    let mut b = a.encode().unwrap();
    b[8] = 255;
    assert!(Arrangement::parse(&b).is_err());
    assert!(a.required_flags(&[1]).is_err());
    a.sources = 2;
    assert_eq!(a.encode(), Err("UNUSED_SOURCE"));
    a.clips[0].start = u32::MAX;
    assert_eq!(a.encode(), Err("CLIP_RANGE"));
}

#[test]
fn fades_cross_blocks_and_require_gain_permission() {
    let mut a = mix();
    a.frames = 1028;
    a.clips[0].to = 5;
    a.clips[0].fade_in = 2;
    a.clips[0].fade_out = 2;
    let bytes = a.encode().unwrap();
    assert_eq!(bytes[0], 3);
    assert_eq!(Arrangement::parse(&bytes).unwrap(), a);
    assert_eq!(a.required_flags(&[5]).unwrap(), [8 | 16]);
    let data = [0, 64].repeat(5);
    let (pcm, _) = a.render(&[Source::new(&data, 1).unwrap()]).unwrap();
    let levels: Vec<_> = pcm[4092..]
        .chunks_exact(4)
        .map(|pair| i16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    assert_eq!(levels, [0, 8192, 16384, 8192, 0]);
    a.clips[0].fade_out = 3;
    assert_eq!(a.encode(), Err("CLIP_RANGE"));
    let mut redundant = bytes;
    let end = redundant.len();
    redundant[end - 8..].fill(0);
    assert_eq!(Arrangement::parse(&redundant), Err("NON_CANONICAL_RECIPE"));
}
