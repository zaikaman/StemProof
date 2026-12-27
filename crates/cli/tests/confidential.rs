use std::process::Command;

#[test]
fn recorded_studio_settlement_is_redacted_until_the_matching_opening() {
    for (receipt, matching, system) in [
        ("studio.conf", "studio.spview", "UltraHonk-non-ZK"),
        ("zk-studio.conf", "zk-studio.spview", "UltraHonk-ZK"),
    ] {
        for (key, exit, reason) in [
            (None, 2, "VIEW_KEY_MISSING"),
            (Some(matching), 0, "CONFIDENTIAL_MATCH"),
            (Some("rehearsal.spview"), 1, "CONFIDENTIAL_MISMATCH"),
        ] {
            let mut command = Command::new(env!("CARGO_BIN_EXE_stemproof"));
            command.current_dir("../../fixtures/confidential").args([
                "verify-confidential",
                receipt,
                "--policy",
                if receipt.starts_with("zk-") {
                    "zk-policy.json"
                } else {
                    "policy.json"
                },
                "--validators",
                "../trust/validators.toml",
            ]);
            if let Some(path) = key {
                command.args(["--view-key", path]);
            }
            let result = command.output().unwrap();
            assert_eq!(result.status.code(), Some(exit));
            let report: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
            assert_eq!(report["reason"], reason);
            assert_eq!(report["amount"].as_str(), (exit == 0).then_some("70000000"));
            assert_eq!(
                report["proofSystem"].as_str(),
                (exit != 1).then_some(system)
            );
        }
    }
}

#[test]
fn compliance_requires_the_client_commitment() {
    for (path, code, reason) in [
        ("brief.txt", 0, "ZK_PROOF_MATCH"),
        ("studio.txt", 1, "ZK_INPUT_MISMATCH"),
    ] {
        let result = Command::new(env!("CARGO_BIN_EXE_stemproof"))
            .current_dir("../../fixtures/compliance")
            .args([
                "verify-compliance",
                "checkout.stpf",
                "--brief",
                path,
                "--policy",
                "policy.json",
                "--validators",
                "../trust/validators.toml",
            ])
            .output()
            .unwrap();
        assert_eq!(result.status.code(), Some(code));
        let report: serde_json::Value = serde_json::from_slice(&result.stdout).unwrap();
        assert_eq!(report["reason"], reason);
        assert!(report.get("amount").is_none());
    }
}
