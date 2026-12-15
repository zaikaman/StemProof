use stemproof_audio::{
    audibility::Signal::*,
    pcm::mono,
    peaks::peaks,
    recipe::{Recipe, Track},
    render::analyze,
};
#[test]
fn isolation_and_clipping() {
    let a = mono(&[1, 0, 0, 0], 48000, 1).unwrap();
    let b = mono(&[255, 255, 0, 0], 48000, 1).unwrap();
    let t = Track {
        from: 0,
        to: 2,
        start: 0,
        gain: 32768,
        mute: false,
    };
    let mut r = Recipe {
        kind: 0,
        frames: 2,
        tracks: [t; 3],
    };
    r.tracks[2].mute = true;
    let mix = analyze([a, b, a], &r).unwrap();
    assert_eq!(mix.signals, [Active, Active, Muted]);
    assert_eq!(mix.pcm, [0; 8]);
    r.tracks[0].gain = 32767;
    r.tracks[1].gain = 0;
    r.tracks[2].gain = 0;
    assert_eq!(
        analyze([a, b, a], &r).unwrap().signals,
        [Silent, Silent, Muted]
    );
    r.tracks[0].from = 1;
    r.tracks[0].gain = 131072;
    assert_eq!(analyze([a, b, a], &r).unwrap().signals[0], Silent);
    let loud = mono(&[255, 127, 0, 128], 48000, 1).unwrap();
    assert_eq!(
        analyze(
            [loud; 3],
            &Recipe {
                tracks: [t; 3],
                ..r
            }
        )
        .unwrap()
        .clipped,
        2
    );
}
#[test]
fn buckets() {
    let a = mono(&[0, 0, 0, 128, 255, 127, 0, 128, 1, 0], 48000, 1).unwrap();
    assert_eq!(
        peaks(a, 2).unwrap(),
        [i16::MIN, 0, i16::MIN, i16::MAX, 1, 1]
    );
    assert_eq!(peaks(a, 5).unwrap(), [i16::MIN, i16::MAX]);
    assert!(peaks(a, 0).is_err());
}
