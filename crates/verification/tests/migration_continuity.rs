use serde_json::Value;
use std::{fs, path::Path};
use stemproof_verification::{findings::Status, review::review};

#[test]
fn historical_coverage_stays_bound_to_the_original_epoch() {
    let fixture = Path::new("../../fixtures");
    let read = |name: &str| fs::read(fixture.join(name)).unwrap();
    let wav = read("masters/a.wav");
    let brief = read("briefs/a.json");
    let validators = read("trust/validators.toml");
    let dated = read("trust/policy.json");
    let verify = |policy: &[u8]| review(&wav, None, &brief, policy, &validators);
    let before = verify(&dated);
    assert_eq!(before.overall, Status::Pass);
    let mut replacement: Value = serde_json::from_slice(&dated).unwrap();
    replacement["epoch"] = "new-deployment".into();
    // The label is supplied by the reviewer. The proof binds the ledger number.
    replacement["firstLedger"] = (before.context.ledger.unwrap() + 1).into();
    assert_ne!(
        verify(&serde_json::to_vec(&replacement).unwrap()).overall,
        Status::Pass
    );
    assert_eq!(
        serde_json::to_value(before).unwrap(),
        serde_json::to_value(verify(&dated)).unwrap()
    );
}

// The historical quote format has its own signed digests. Use the corresponding
// locked verifier from the archive, without widening current enrollment rules.
#[cfg(feature = "fleet-rehearsal")]
#[test]
fn both_dated_deliveries_survive_the_compiled_fleet_migration() {
    use sha2::{Digest, Sha256};
    use std::process::Command;
    let dir = Path::new("../../target/fleet");
    let executable = |name: &str| format!("{name}{}", std::env::consts::EXE_SUFFIX);
    let replay = |base: &Path, binary: &Path, schema: &str| {
        let policy = fs::read(base.join("fixtures/trust/policy.json")).unwrap();
        let snapshot: Value = serde_json::from_slice(&policy).unwrap();
        assert_eq!(snapshot["schema"], schema);
        let out = Command::new(binary.canonicalize().unwrap())
            .current_dir(base)
            .args([
                "verify",
                "fixtures/masters/a.wav",
                "--brief",
                "fixtures/briefs/a.json",
                "--policy",
                "fixtures/trust/policy.json",
                "--validators",
                "fixtures/trust/validators.toml",
                "--json",
            ])
            .output()
            .unwrap();
        assert_eq!(
            out.status.code(),
            Some(0),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        let report: Value = serde_json::from_slice(&out.stdout).unwrap();
        assert_eq!(report["overall"], "pass");
        assert_eq!(
            report["context"]["policyHash"],
            hex::encode(Sha256::digest(policy))
        );
        assert_eq!(report["context"]["transfers"].as_array().unwrap().len(), 3);
        out.stdout
    };
    let reports = || {
        [
            replay(
                &dir.join("history"),
                &dir.join("archive-build/debug")
                    .join(executable("stemproof")),
                "stemproof/policy/1",
            ),
            replay(
                Path::new("../.."),
                &Path::new("../../target/debug").join(executable("stemproof")),
                "stemproof/policy/2",
            ),
        ]
    };
    let before = reports();
    let run = Command::new(dir.join(executable("contracts")).canonicalize().unwrap())
        .current_dir("../../contracts/arrangement")
        .env("FLEET_SNAPSHOT_DIR", dir.canonicalize().unwrap())
        .args(["test_migrate::", "--test-threads=1"])
        .output()
        .unwrap();
    let log = String::from_utf8(run.stdout).unwrap();
    assert!(
        run.status.success(),
        "{log} {}",
        String::from_utf8_lossy(&run.stderr)
    );
    for name in [
        "invalid_councils_cannot_create_a_fleet",
        "frozen_checkout_cannot_opt_in",
        "governed_single_contract_upgrade_preserves_all_v4_state",
        "governed_upgrade_preserves_history_and_rolls_back",
    ] {
        assert!(
            log.contains(&format!("test_migrate::{name} ... ok")),
            "{log}"
        );
    }
    assert_eq!(before, reports());
}
