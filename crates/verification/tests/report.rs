use serde_json::json;
use std::fs::read;
use stemproof_verification::{findings::*, review::review};
fn file(s: &str) -> Vec<u8> {
    read(format!("../../fixtures/{s}")).unwrap()
}
#[test]
fn verdict_matrix() {
    let a = file("masters/a.wav");
    let b = file("briefs/b.json");
    let policy = file("trust/policy.json");
    let v = file("trust/validators.toml");
    let report = review(&a, None, &file("briefs/a.json"), &policy, &v);
    assert_eq!(report.overall, Status::Pass);
    assert_eq!(report.context.transfers.unwrap().len(), 3);
    assert_eq!(review(&a, None, &[], &[], &[]).overall, Status::Unknown);
    let sample = file("tampered/sample.wav");
    let check = || review(&sample, None, &b, &[], &[]);
    let x = check();
    assert_eq!(x.overall, Status::Fail);
    assert_eq!(json!(x), json!(check()));
    let find = |code: &str| {
        x.findings
            .iter()
            .find(|f| f.reason.as_str() == code)
            .unwrap()
    };
    assert_eq!(find("PCM_MISMATCH").actual, json!({"frame":1,"channel":0}));
    let f = find("CAMPAIGN_MISMATCH");
    assert_eq!(json!(f.target), "slot:0");
    assert_ne!(f.expected, f.actual);
    assert!(
        x.findings
            .iter()
            .filter(|f| f.check == Check::Signatures)
            .all(|f| f.status == Status::Pass)
    );
    assert!(x.findings.windows(2).all(|w| w[0].check <= w[1].check));
    assert_eq!(overall(&[]), Status::Unknown);
    assert_eq!(
        overall(&[Finding::new(Check::Audio, None, Status::Pass, "OK")]),
        Status::Unknown
    );
}
#[test]
fn receipt_and_text_are_independent() {
    let a = file("masters/a.wav");
    let b = file("briefs/a.json");
    let p = file("trust/policy.json");
    let v = file("trust/validators.toml");
    let mut wav = file("tampered/receipt.wav");
    let mut changed = a;
    let offset = changed
        .windows(13)
        .position(|w| w == br#""agreement":""#)
        .unwrap()
        + 13;
    changed[offset] = b'!';
    for (raw, reason) in [(&mut wav, "WRONG_ORDER"), (&mut changed, "TERMS_CHANGED")] {
        let r = review(raw, None, &b, &p, &v);
        assert_eq!(r.overall, Status::Fail);
        assert!(r.findings.iter().any(|f| f.reason.as_str() == reason));
        assert!(
            r.findings
                .iter()
                .any(|f| f.reason.as_str() == "EDITION_VALID")
        );
    }
}

#[test]
fn unsupported_renderer_withholds_approval() {
    let mut wav = file("masters/a.wav");
    let first = wav.windows(10).position(|w| w == br#""recipe":""#).unwrap() + 10;
    wav[first + 1] = b'2';
    let result = review(&wav, None, &[], &[], &[]);
    assert_eq!(result.overall, Status::Unknown);
    assert_eq!(result.findings[0].reason.as_str(), "UNSUPPORTED_VERSION");
}
