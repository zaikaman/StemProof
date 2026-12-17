use serde_json::Value;
use std::process::Command;

fn check(report: &Value, name: &str, reason: &str) {
    let mut findings = report["findings"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|f| f["check"] == name)
        .peekable();
    assert!(findings.peek().is_some(), "missing {name}");
    if reason == "PASS" {
        assert!(
            findings.all(|f| f["status"] == "pass"),
            "expected {name} to pass"
        );
    } else {
        assert!(
            findings.any(|f| f["reason"] == reason),
            "missing {name}: {reason}"
        );
    }
}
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
        check(&report, "settlement", "NO_POLICY");
        check(&report, "signatures", "PASS");
        check(&report, "scope", "NO_BRIEF");
        if code == 1 {
            let mismatch = report["findings"]
                .as_array()
                .unwrap()
                .iter()
                .find(|f| f["reason"] == "PCM_MISMATCH")
                .unwrap();
            assert_eq!(mismatch["actual"]["frame"], 0);
            assert_eq!(mismatch["actual"]["channel"], 0);
        }
        pcm[0] ^= 1;
    }
    std::fs::remove_file(path).unwrap();
}
#[test]
fn grant_preflight() {
    let c: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let m = &c[0]["manifest"];
    let mut order = serde_json::json!({"purchase":m["purchase"],"privateTerms":m["privateTerms"]});
    let path = std::env::temp_dir().join(format!("stemproof-quotes-{}.json", std::process::id()));
    for code in [0, 1] {
        std::fs::write(&path, order.to_string()).unwrap();
        let out = Command::new(env!("CARGO_BIN_EXE_stemproof"))
            .arg("order")
            .arg(&path)
            .output()
            .unwrap();
        assert_eq!(out.status.code(), Some(code));
        order["purchase"]["items"][1]["grantSignature"] =
            c[1]["manifest"]["purchase"]["items"][1]["grantSignature"].clone();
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
        for (name, reason) in [
            ("structure", "PASS"),
            ("signatures", "PASS"),
            ("recognition", "PASS"),
            ("audio", audio),
            ("scope", scope),
            ("settlement", payment),
        ] {
            check(&result, name, reason);
        }
        let transfers = &result["context"]["transfers"];
        if payment == "PASS" {
            assert_eq!(transfers.as_array().unwrap().len(), 3)
        } else {
            assert!(transfers.is_null())
        }
    }
}
