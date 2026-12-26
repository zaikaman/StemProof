use std::fs::read;
use stemproof_package::riff;
use stemproof_verification::{findings::Status, review::review};
#[test]
fn sidecar_never_overrides() {
    let file = |s: &str| read(format!("../../fixtures/{s}")).unwrap();
    let a = file("masters/a.wav");
    let b = file("masters/b.wav");
    let (pcm, Some(x)) = riff::read(&a).unwrap() else {
        panic!()
    };
    let y = riff::read(&b).unwrap().1.unwrap();
    let clean = riff::write(pcm, None).unwrap();
    let test = |wav: &[u8], backup: Option<&[u8]>, status, code: &str| {
        let r = review(
            wav,
            backup,
            &file("briefs/a.json"),
            &file("trust/policy.json"),
            &file("trust/validators.toml"),
        );
        assert_eq!(r.overall, status, "{code}");
        assert!(
            r.findings.iter().any(|f| f.reason.as_str() == code),
            "{code}"
        );
    };
    test(&clean, None, Status::Unknown, "EVIDENCE_MISSING");
    test(&clean, Some(x), Status::Pass, "BACKUP_USED");
    test(&a, Some(x), Status::Pass, "BACKUP_MATCH");
    test(&clean, Some(y), Status::Fail, "CAMPAIGN_MISMATCH");
    test(&a, Some(y), Status::Fail, "BACKUP_CONFLICT");
    test(
        &riff::write(pcm, Some(b"broken")).unwrap(),
        Some(x),
        Status::Fail,
        "BAD_STPF",
    );
    let mut changed = clean.clone();
    changed[44] ^= 1;
    test(&changed, Some(x), Status::Fail, "PCM_MISMATCH");
    let mut duplicate = a.clone();
    duplicate.extend_from_slice(&a[clean.len()..]);
    let len = (duplicate.len() - 8) as u32;
    duplicate[4..8].copy_from_slice(&len.to_le_bytes());
    test(&duplicate, Some(x), Status::Fail, "DUPLICATE_CHUNK");
    let mut trailing = x.to_vec();
    trailing.extend_from_slice(b"XXXX");
    test(&clean, Some(&trailing), Status::Fail, "TRAILING_DATA");
}
