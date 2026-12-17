use stemproof_audio::pcm::*;
#[test]
fn boundaries() {
    for n in [1, 1_440_000, 5_760_000] {
        let bytes = vec![0; n * 2];
        assert_eq!(mono(&bytes, 48000, 1).unwrap().frames(), n as u32);
    }
    for n in [0, 1, 3, 11_520_002] {
        assert!(mono(&vec![0; n], 48000, 1).is_err())
    }
    assert!(mono(&[0, 0], 44100, 1).is_err());
    assert!(mono(&[0; 4], 48000, 2).is_err());
    assert_eq!(mono(&[0, 128], 48000, 1).unwrap().sample(0), Some(-32768));
}
#[test]
fn independent_hashes() {
    let v: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    for x in v[0]["vectors"].as_array().unwrap() {
        let bytes = hex::decode(x["preimage"].as_str().unwrap()).unwrap();
        let d = match x["label"].as_str().unwrap() {
            "mono48" => mono(&bytes[24..], 48000, 1).unwrap().digest(),
            "stereo48" => stereo(&bytes[26..]).unwrap().digest(),
            _ => continue,
        };
        assert_eq!(hex::encode(d), x["digest"]);
    }
}
