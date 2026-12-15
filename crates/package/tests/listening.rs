use stemproof_package::{listening, riff};
#[test]
fn clean_by_construction() {
    let master = include_bytes!("../../../fixtures/masters/a.wav");
    let (pcm, _) = riff::read(master).unwrap();
    let private = riff::write(
        pcm,
        Some(b"artist-path private-terms proof-bytes key-secret"),
    )
    .unwrap();
    let clean = listening::write(riff::read(&private).unwrap().0).unwrap();
    assert_eq!(&clean[..4], b"RIFF");
    assert_eq!(&clean[8..20], b"WAVEfmt \x10\0\0\0");
    assert_eq!(&clean[36..40], b"data");
    assert_eq!(
        u32::from_le_bytes(clean[40..44].try_into().unwrap()) as usize,
        pcm.len()
    );
    assert_eq!(&clean[44..], pcm);
    for tag in ["artist-path", "private-terms", "proof-bytes", "key-secret"] {
        assert!(!clean.windows(tag.len()).any(|v| v == tag.as_bytes()))
    }
    assert!(listening::write(&pcm[1..]).is_err());
}
