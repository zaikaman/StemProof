use proptest::prelude::*;
use stemproof_audio::{
    pcm::{MAX, mono},
    recipe::{Recipe, Track},
    render::render,
};

fn part() -> impl Strategy<Value = (Vec<i16>, usize, usize, u32, u32, bool)> {
    (
        prop::collection::vec(any::<i16>(), 1..65),
        any::<usize>(),
        any::<usize>(),
        0..32u32,
        prop_oneof![Just(0), Just(131072), 0..131073u32],
        any::<bool>(),
    )
}

proptest! {
    #[test]
    fn integer_reference(parts in prop::collection::vec(part(),3)) {
        let mut sums = [0i64; 96];
        let mut tracks = Vec::new();
        let mut raw = Vec::new();
        for (samples, left, right, start, gain, mute) in parts {
            let from = left % samples.len();
            let to = from + 1 + right % (samples.len()-from);
            for (sum, s) in sums[start as usize..].iter_mut().zip(&samples[from..to]) {
                if !mute { *sum += i64::from(*s) * i64::from(gain) }
            }
            tracks.push(Track { from:from as u32, to:to as u32, start, gain, mute });
            raw.push(samples.into_iter().flat_map(i16::to_le_bytes).collect::<Vec<_>>());
        }
        let mut r = Recipe { kind:0, frames:96, tracks:tracks.try_into().unwrap() };
        let sources = std::array::from_fn(|i|mono(&raw[i],48000,1).unwrap());
        let expected: Vec<_> = sums.into_iter().flat_map(|n| {
            let value = ((n + 32768*n.signum()) / 65536).clamp(-32768,32767) as i16;
            [value,value].into_iter().flat_map(i16::to_le_bytes)
        }).collect();
        prop_assert_eq!(render(sources,&r).unwrap(),expected);
        let t = &mut r.tracks[0];
        t.start = 96 - (t.to-t.from);
        prop_assert!(render(sources,&r).is_ok());
        r.tracks[0].start += 1;
        prop_assert!(render(sources,&r).is_err());
        r.tracks[0].start = u32::MAX;
        prop_assert!(render(sources,&r).is_err());
        r.tracks[0].start = 0;
        r.tracks[0].to = r.tracks[0].from;
        prop_assert!(render(sources,&r).is_err());
    }
}

#[test]
fn length_limits() {
    let b = vec![0; MAX * 2 + 2];
    for n in [0, 1, MAX, MAX + 1] {
        assert_eq!(mono(&b[..2 * n], 48000, 1).is_ok(), n == 1 || n == MAX);
    }
}
