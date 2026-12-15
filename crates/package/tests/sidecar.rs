use stemproof_package::{evidence::Evidence, listening, private, riff, sidecar};
#[test]
fn round_trip() {
    let master = include_bytes!("../../../fixtures/masters/a.wav");
    let (pcm, payload) = riff::read(master).unwrap();
    let mut e = Evidence::parse(payload.unwrap()).unwrap();
    let mut proof = e.proof.to_vec();
    if payload.unwrap().len().is_multiple_of(2) {
        proof.push(b' ')
    }
    e.proof = &proof;
    let backup = sidecar::write(&e).unwrap();
    let wav = private::write(pcm, &e).unwrap();
    assert_eq!(wav.last(), Some(&0));
    assert_eq!(riff::read(&wav).unwrap(), (pcm, Some(backup.as_slice())));
    assert!(riff::read(&wav[..wav.len() - 1]).is_err());
    let stripped = listening::write(pcm).unwrap();
    assert_eq!(riff::read(&stripped).unwrap(), (pcm, None));
    assert_eq!(Evidence::parse(&backup).unwrap().encode().unwrap(), backup);
    assert!(Evidence::parse(&backup[1..]).is_err());
    let oversized = vec![0; 20 * 1024 * 1024 + 1];
    e.proof = &oversized;
    assert!(private::write(pcm, &e).is_err());
    assert!(sidecar::write(&e).is_err());
}
