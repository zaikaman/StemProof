use stemproof_audio::{pcm::mono, recipe::*, render::*};
fn track(gain: u32) -> Track {
    Track {
        start: 0,
        from: 0,
        to: 1,
        gain,
        mute: false,
    }
}
fn one(input: [i16; 3], gain: [u32; 3], want: i16) {
    let samples = input.map(i16::to_le_bytes);
    let recipe = Recipe {
        kind: 0,
        frames: 1,
        tracks: gain.map(track),
    };
    let out = render(
        samples.each_ref().map(|s| mono(s, 48000, 1).unwrap()),
        &recipe,
    )
    .unwrap();
    assert_eq!(out, want.to_le_bytes().repeat(2));
}
#[test]
fn rounding() {
    one([0; 3], [65536; 3], 0);
    one([1, 0, 0], [32768; 3], 1);
    one([-1, 0, 0], [32768; 3], -1);
    one([1, 1, 0], [32768; 3], 1);
    one([32767, 32767, -32768], [65536; 3], 32766);
    one([30000; 3], [65536; 3], 32767);
    one([-30000; 3], [65536; 3], -32768);
}
#[test]
fn offsets() {
    let mut r = Recipe {
        kind: 0,
        frames: 3,
        tracks: [track(65536); 3],
    };
    r.tracks[0] = Track {
        from: 1,
        to: 2,
        start: 1,
        ..track(65536)
    };
    r.tracks[1].mute = true;
    r.tracks[2].gain = 0;
    let m = mono(&[2, 0, 3, 0, 4, 0], 48000, 1).unwrap();
    assert_eq!(
        render([m; 3], &r).unwrap(),
        [0, 0, 0, 0, 3, 0, 3, 0, 0, 0, 0, 0]
    );
    let b = r.encode();
    assert_eq!(Recipe::parse(&b).unwrap(), r);
    for (i, v) in [(0, 2), (1, 2), (22, 2), (18, 255), (14, 255), (10, 255)] {
        let mut x = b;
        x[i] = v;
        assert!(Recipe::parse(&x).is_err())
    }
    r.tracks[0].to = 4;
    assert!(render([m; 3], &r).is_err());
}
