use std::process::Command;
use stemproof_package::{evidence::Evidence, riff};
#[test]
fn unknown_is_never_paid() {
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let raw = cases[0]["manifest"].to_string();
    let proof = include_bytes!("../../../fixtures/receipts/upstream/bundle-65802222.json");
    let e = Evidence {
        manifest: raw.as_bytes(),
        sources: [&[0, 0, 255, 255], &[1, 0, 255, 255], &[2, 0, 255, 255]],
        proof,
    };
    let path = std::env::temp_dir().join(format!("stemproof-review-{}.wav", std::process::id()));
    let mut pcm = [3, 0, 3, 0, 253, 255, 253, 255];
    for code in [2, 1] {
        std::fs::write(
            &path,
            riff::write(&pcm, Some(&e.encode().unwrap())).unwrap(),
        )
        .unwrap();
        let out = Command::new(env!("CARGO_BIN_EXE_stemproof"))
            .arg("verify")
            .arg(&path)
            .arg("--json")
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(code));
        let report: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(report["settlement"], "NO_POLICY");
        assert_eq!(report["consent"], "PASS");
        assert_eq!(report["scope"], "NO_BRIEF");
        if code == 1 {
            assert_eq!(report["audio"], "PCM_MISMATCH:0:0")
        }
        pcm[0] ^= 1;
    }
    std::fs::remove_file(path).unwrap();
}
#[test]
fn quote_preflight() {
    let c: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let m = &c[0]["manifest"];
    let mut order = serde_json::json!({"purchase":m["purchase"],"privateTerms":m["privateTerms"],"quotes":c[0]["quotes"]});
    let path = std::env::temp_dir().join(format!("stemproof-quotes-{}.json", std::process::id()));
    for code in [0, 1] {
        std::fs::write(&path, order.to_string()).unwrap();
        let out = Command::new(env!("CARGO_BIN_EXE_stemproof"))
            .arg("order")
            .arg(&path)
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(code));
        order["quotes"][1] = c[1]["quotes"][1].clone();
    }
    std::fs::remove_file(path).unwrap();
}
#[test]
fn historical_replay() {
    for (path, brief, exit, audio, scope, payment) in [
        ("masters/a", "a", 0, "PASS", "PASS", "PASS"),
        ("masters/b", "b", 0, "PASS", "PASS", "PASS"),
        ("masters/b", "a", 1, "PASS", "CAMPAIGN_MISMATCH", "PASS"),
        ("masters/a", "b", 1, "PASS", "CAMPAIGN_MISMATCH", "PASS"),
        ("tampered/receipt", "a", 1, "PASS", "PASS", "WRONG_ORDER"),
        ("tampered/sample", "a", 1, "PCM_MISMATCH", "PASS", "PASS"),
    ] {
        let out = Command::new(env!("CARGO_BIN_EXE_stemproof"))
            .current_dir("../../fixtures")
            .args([
                "verify",
                &format!("{path}.wav"),
                "--brief",
                &format!("briefs/{brief}.json"),
                "--policy",
                "trust/policy.json",
                "--validators",
                "trust/validators.toml",
                "--json",
            ])
            .output()
            .unwrap();
        assert_eq!(
            out.status.code(),
            Some(exit),
            "{path} {}",
            String::from_utf8_lossy(&out.stdout)
        );
        let result: serde_json::Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(result["consent"], "PASS");
        assert_eq!(result["edition"], "PASS");
        assert_eq!(result["recognition"], "PASS");
        assert!(result["audio"].as_str().unwrap().starts_with(audio));
        assert_eq!(result["scope"], scope);
        assert_eq!(result["settlement"], payment);
        if payment == "PASS" {
            assert_eq!(result["audit"]["transfers"].as_array().unwrap().len(), 3)
        } else {
            assert!(result["audit"].is_null())
        }
    }
}
