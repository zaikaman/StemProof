use serde_json::{Value, json};
use std::{
    fs,
    path::PathBuf,
    process::{Command, Output},
};
use stemproof_package::{evidence::Evidence, riff};

const TRUST: [&str; 4] = [
    "--policy",
    "trust/policy.json",
    "--validators",
    "trust/validators.toml",
];
const A: &str = "masters/a.wav";
const BRIEF: &str = "briefs/a.json";

fn cli(args: &[&str], exit: i32) -> Output {
    let out = Command::new(env!("CARGO_BIN_EXE_stemproof"))
        .current_dir("../../fixtures")
        .args(args)
        .output()
        .unwrap();
    assert_eq!(
        out.status.code(),
        Some(exit),
        "{args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    out
}

fn json_output(out: &Output) -> Value {
    assert!(out.stderr.is_empty());
    serde_json::from_slice(&out.stdout).unwrap()
}

fn temporary(label: &str) -> PathBuf {
    std::env::temp_dir().join(format!("stemproof-{}-{label}", std::process::id()))
}

#[test]
fn verify_modes_and_privacy() {
    let wav = fs::read("../../fixtures/masters/a.wav").unwrap();
    let payload = riff::read(&wav).unwrap().1.unwrap();
    let m: Value = serde_json::from_slice(Evidence::parse(payload).unwrap().manifest).unwrap();
    let terms = &m["privateTerms"][0];
    for (brief, exit, overall, reason) in [
        (Some(BRIEF), 0, "pass", "PCM_MATCH"),
        (Some("briefs/b.json"), 1, "fail", "CAMPAIGN_MISMATCH"),
        (None, 2, "unknown", "NO_BRIEF"),
    ] {
        let mut args = vec!["verify", A];
        args.extend(TRUST);
        if let Some(path) = brief {
            args.extend(["--brief", path]);
        }
        for machine in [false, true] {
            if machine {
                args.push("--json");
            }
            let out = cli(&args, exit);
            for stream in [&out.stdout, &out.stderr] {
                let s = std::str::from_utf8(stream).unwrap();
                for secret in [
                    terms["agreement"].as_str().unwrap().lines().next().unwrap(),
                    terms["salt"].as_str().unwrap(),
                    m["edition"]["signature"].as_str().unwrap(),
                ] {
                    assert!(!s.contains(secret));
                }
            }
            if machine {
                let r = json_output(&out);
                assert_eq!(r["schema"], "stemproof/review/1");
                assert_eq!(r["overall"], overall);
                assert!(r["manifest"].is_null());
                assert!(
                    r["findings"]
                        .as_array()
                        .unwrap()
                        .iter()
                        .any(|f| f["reason"] == reason)
                );
            } else {
                let s = std::str::from_utf8(&out.stdout).unwrap();
                assert!(
                    s.contains(&overall.to_uppercase())
                        && s.contains(reason)
                        && s.contains("Settlement")
                );
                assert!(!s.starts_with('{'));
            }
        }
    }
}

#[test]
fn usage_and_io_are_diagnostics() {
    for args in [
        vec!["verify"],
        vec!["verify", A, "--brief"],
        vec!["verify", A, "--brief", "--json"],
        vec!["verify", A, "--json", "--json"],
        vec!["verify", A, "--backup", "a", "--backup", "b"],
        vec!["verify", A, "--epoch", "from-wav"],
        vec!["verify", "missing.wav", "--json"],
        vec![
            "verify",
            "tampered/sample.wav",
            "--policy",
            "missing.json",
            "--json",
        ],
    ] {
        let out = cli(&args, 3);
        assert!(out.stdout.is_empty());
        let error = std::str::from_utf8(&out.stderr).unwrap();
        assert!(error.contains("verify MASTER.wav") || error.contains("IO"));
    }
}

#[test]
fn backup_rechecks_the_selected_audio() {
    let wav = fs::read("../../fixtures/masters/a.wav").unwrap();
    let path = temporary("matching.stpf");
    fs::write(&path, riff::read(&wav).unwrap().1.unwrap()).unwrap();
    let mut args = vec!["verify", "audio/mix.wav", "--json", "--brief", BRIEF];
    args.extend(TRUST);
    assert_eq!(json_output(&cli(&args, 2))["overall"], "unknown");
    args.extend(["--backup", path.to_str().unwrap()]);
    assert_eq!(json_output(&cli(&args, 0))["overall"], "pass");
    args[1] = "masters/b.wav";
    assert_eq!(json_output(&cli(&args, 1))["overall"], "fail");
    fs::remove_file(path).unwrap();
}

#[test]
fn independent_brief_roundtrip() {
    let out = temporary("brief.json");
    let src: Value = serde_json::from_str(include_str!("../../../fixtures/briefs/a.json")).unwrap();
    let path = out.to_str().unwrap();
    let create = [
        "brief",
        "create",
        "--campaign",
        src["campaignId"].as_str().unwrap(),
        "--recipient",
        src["recipientId"].as_str().unwrap(),
        "--label",
        src["label"].as_str().unwrap(),
        "--use-code",
        "1",
        "--use-at",
        src["useAt"].as_str().unwrap(),
        "--out",
        path,
    ];
    cli(&create, 0);
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(&out).unwrap()).unwrap(),
        src
    );
    cli(&["brief", "check", "--brief", path], 0);
    cli(&["brief", "check", "--brief", "trust/policy.json"], 1);
    cli(&["brief", "check"], 3);
    cli(&create, 3);
    fs::remove_file(out).unwrap();
}

#[test]
fn enrollment_requires_independent_inputs_and_preserves_history() {
    let dir = temporary("policy");
    fs::create_dir(&dir).unwrap();
    let dep = dir.join("deployment.json");
    let roster = dir.join("roster.json");
    let out = dir.join("new.json");
    let previous = include_bytes!("../../../fixtures/trust/policy.json");
    let mut next: Value = serde_json::from_slice(previous).unwrap();
    next["firstLedger"] = json!(6250001);
    next["lastLedger"] = json!(6251000);
    next["policyId"] = json!("02".repeat(32));
    next["signers"][0]["publicKey"] =
        json!("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
    let mut deployment = next.clone();
    deployment["schema"] = json!("stemproof/deployment/1");
    let fields = deployment.as_object_mut().unwrap();
    fields.remove("validatorFileSha256");
    fields.remove("signers");
    fs::write(&dep, deployment.to_string()).unwrap();
    let enrollment = [
        "policy",
        "enroll",
        "--deployment",
        dep.to_str().unwrap(),
        "--roster",
        roster.to_str().unwrap(),
        "--validators",
        "trust/validators.toml",
        "--out",
        out.to_str().unwrap(),
    ];
    fs::write(&roster, previous).unwrap();
    cli(&enrollment, 1);
    assert!(!out.exists());
    fs::write(
        &roster,
        json!({"schema":"stemproof/roster/1","signers":next["signers"]}).to_string(),
    )
    .unwrap();
    cli(&enrollment, 0);
    cli(&enrollment, 3);
    assert_eq!(
        serde_json::from_slice::<Value>(&fs::read(&out).unwrap()).unwrap(),
        next
    );
    for file in ["trust/policy.json", out.to_str().unwrap()] {
        cli(
            &[
                "policy",
                "check",
                "--policy",
                file,
                "--validators",
                "trust/validators.toml",
            ],
            0,
        );
    }
    cli(
        &[
            "policy",
            "check",
            "--policy",
            BRIEF,
            "--validators",
            "trust/validators.toml",
        ],
        1,
    );
    cli(&["policy", "check", "--policy", "trust/policy.json"], 3);
    assert_eq!(
        &fs::read("../../fixtures/trust/policy.json").unwrap(),
        previous
    );
    for file in [dep, roster, out] {
        fs::remove_file(file).unwrap();
    }
    fs::remove_dir(dir).unwrap();
}

#[test]
fn malformed_external_files_are_not_omissions() {
    let missing = json_output(&cli(&["verify", A, "--json"], 2));
    let invalid = json_output(&cli(
        &[
            "verify",
            A,
            "--json",
            "--brief",
            "trust/policy.json",
            "--policy",
            BRIEF,
            "--validators",
            "trust/validators.toml",
        ],
        1,
    ));
    for (report, expected) in [
        (missing, ["NO_BRIEF", "NO_POLICY"]),
        (invalid, ["BAD_BRIEF", "BAD_POLICY"]),
    ] {
        let rows = report["findings"].as_array().unwrap();
        for reason in expected {
            assert!(rows.iter().any(|f| f["reason"] == reason))
        }
        assert!(
            rows.iter()
                .any(|f| f["reason"] == "PCM_MATCH" && f["status"] == "pass")
        );
        assert!(report["context"]["transfers"].is_null());
    }
}
