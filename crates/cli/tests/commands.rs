use serde_json::{Value, json};
use std::{
    fs,
    path::PathBuf,
    process::{Command, Output},
};
use stemproof_audio::arrangement::Arrangement;
use stemproof_package::{evidence::Evidence, multitrack::Sidecar, riff, wav};

const RECEIPT: &str = "{\"schema\":\"stemproof/decision/1\",\"event\":{\"reviewId\":\"review-1\",\"versionId\":\"version-1\",\"versionNumber\":2,\"label\":\"Master\",\"previewHash\":\"5975cf1bba432391c94667f5886225f69377c0aa8b9fa21fddfb21c89bcf9092\",\"campaignLabel\":\"Campaign\",\"campaignId\":\"1111111111111111111111111111111111111111111111111111111111111111\",\"orderDigest\":\"2222222222222222222222222222222222222222222222222222222222222222\",\"editionDigest\":\"3333333333333333333333333333333333333333333333333333333333333333\",\"requestId\":\"request-1\",\"authorName\":\"Editor\",\"note\":\"Looks good\",\"decision\":\"approved\",\"browserKey\":\"8a88e3dd7409f195fd52db2d3cba5d72ca6709bf1d94121bf3748801b40f6f5c\"},\"browserSignature\":\"f9e7c6920755eb63e6fada0dcc1004deef0eca3890bc05807f743acc68b2f065ffde24c23720ebdf7c2c40a6994a37b91571f3d778f62dd62aef874cc1220903\",\"decisionId\":\"decision-1\",\"decidedAt\":\"2026-12-22T00:00:00Z\",\"keyId\":\"6a3803d5f059902a1c6dafbc9ba4729212f7caac08634cc3ae76b27529f03827\",\"serviceSignature\":\"269261d48884080fe2f319e959a01502c7d2daebafa193abae683a2f602be05ca05cdb8c70adcc495f1b50053e461967a06915bb9b9702b7b06a9e3d3296c20d\"}";
const KEYS: &str = "[\"8139770ea87d175f56a35466c34c7ecccb8d8a91b4ee37a25df60f5b8fc9b394\"]";

fn cli(args: &[&str], exit: i32) -> Output {
    let out = Command::new(env!("CARGO_BIN_EXE_stemproof"))
        .current_dir("../../fixtures")
        .args(args)
        .output()
        .unwrap();
    assert_eq!(
        out.status.code(),
        Some(exit),
        "{args:?}: stdout={} stderr={}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    out
}

fn json_output(out: &Output) -> Value {
    assert!(out.stderr.is_empty());
    serde_json::from_slice(&out.stdout).unwrap()
}

fn temporary(label: &str) -> PathBuf {
    std::env::temp_dir().join(format!("stemproof-cmd-{}-{label}", std::process::id()))
}

fn repo_file(path: &str) -> Vec<u8> {
    fs::read(format!("../../fixtures/{path}")).unwrap()
}

fn packed_arrangement() -> Vec<u8> {
    let catalog: Value = serde_json::from_slice(&repo_file("arrangement-catalog.json")).unwrap();
    let rows = catalog.as_array().unwrap();
    let mut out = vec![rows.len() as u8];
    for row in rows {
        let wav_bytes = repo_file(row["audio"].as_str().unwrap());
        let (pcm, channels) = match wav::source(&wav_bytes) {
            Ok(mono) => (mono.bytes().to_vec(), 1u8),
            Err(_) => {
                let (stereo, extra) = riff::read(&wav_bytes).unwrap();
                assert!(extra.is_none());
                (stereo.to_vec(), 2u8)
            }
        };
        out.push(channels);
        out.extend((pcm.len() as u32).to_le_bytes());
        out.extend(pcm);
    }
    out
}

#[test]
fn render_package_order_and_proof_commands_work_offline() {
    let master = repo_file("masters/a.wav");
    let (_, payload) = riff::read(&master).unwrap();
    let evidence = Evidence::parse(payload.unwrap()).unwrap();
    let manifest: Value = serde_json::from_slice(evidence.manifest).unwrap();
    let recipe = manifest["edition"]["recipe"].as_str().unwrap();

    let manifest_path = temporary("pkg-manifest.json");
    let proof_path = temporary("pkg-proof.json");
    fs::write(&manifest_path, evidence.manifest).unwrap();
    fs::write(&proof_path, evidence.proof).unwrap();
    let source_paths: [PathBuf; 3] =
        std::array::from_fn(|i| temporary(&format!("pkg-src-{i}.wav")));
    for (path, source) in source_paths.iter().zip(evidence.sources) {
        fs::write(path, wav::mono_file(source).unwrap()).unwrap();
    }

    let rendered = temporary("render-out.wav");
    let args = [
        "render",
        recipe,
        source_paths[0].to_str().unwrap(),
        source_paths[1].to_str().unwrap(),
        source_paths[2].to_str().unwrap(),
        rendered.to_str().unwrap(),
    ];
    let out = cli(&args, 0);
    let report = json_output(&out);
    assert_eq!(report["masterDigest"].as_str().unwrap().len(), 64);
    assert!(rendered.exists());
    cli(&["render", recipe], 3);
    cli(&args, 3);

    let packaged = temporary("package-out.wav");
    let args = [
        "package",
        manifest_path.to_str().unwrap(),
        "--brief",
        "briefs/a.json",
        "--policy",
        "trust/policy.json",
        "--validators",
        "trust/validators.toml",
        "--proof",
        proof_path.to_str().unwrap(),
        "--drums",
        source_paths[0].to_str().unwrap(),
        "--bass",
        source_paths[1].to_str().unwrap(),
        "--keys",
        source_paths[2].to_str().unwrap(),
        "--out",
        packaged.to_str().unwrap(),
    ];
    let out = cli(&args, 0);
    assert_eq!(json_output(&out)["overall"], "pass");
    assert_eq!(fs::read(&packaged).unwrap(), master);

    let rejected = temporary("package-rejected.wav");
    let mut wrong_args = args.to_vec();
    let brief_index = wrong_args
        .iter()
        .position(|a| *a == "briefs/a.json")
        .unwrap();
    wrong_args[brief_index] = "briefs/b.json";
    let out_index = wrong_args.iter().position(|a| *a == "--out").unwrap() + 1;
    wrong_args[out_index] = rejected.to_str().unwrap();
    let out = cli(&wrong_args, 1);
    assert_eq!(json_output(&out)["overall"], "fail");
    assert!(!rejected.exists());

    // Approval fixture validates the order command, including operation XDR.
    let signing: Value = serde_json::from_slice(&repo_file("vectors/signing.json")).unwrap();
    let approval = json!({
        "purchase": signing[0]["manifest"]["purchase"],
        "privateTerms": signing[0]["manifest"]["privateTerms"],
    });
    let approval_path = temporary("approval.json");
    fs::write(&approval_path, approval.to_string()).unwrap();
    let out = cli(&["order", approval_path.to_str().unwrap()], 0);
    let report = json_output(&out);
    assert_eq!(report["digest"].as_str().unwrap().len(), 64);
    assert!(report["operation"].as_str().unwrap().len() > 20);
    cli(&["order", approval_path.to_str().unwrap(), "extra"], 3);

    // Proof settlement accepts a derived epoch and an explicit one.
    for epoch in [None, Some("testnet-p30-20261218-v2-1")] {
        let mut args = vec![
            "proof",
            "receipts/a/order.json",
            "--proof",
            "receipts/a/proof.json",
            "--policy",
            "trust/policy.json",
            "--validators",
            "trust/validators.toml",
        ];
        if let Some(epoch) = epoch {
            args.extend(["--epoch", epoch]);
        }
        let out = cli(&args, 0);
        assert_eq!(json_output(&out)["ledger"], 6301558);
    }
    let invalid_order = temporary("bad-order.json");
    fs::write(&invalid_order, "{}").unwrap();
    let out = cli(
        &[
            "proof",
            invalid_order.to_str().unwrap(),
            "--proof",
            "receipts/a/proof.json",
        ],
        1,
    );
    assert_eq!(json_output(&out)["error"], "BAD_ORDER");
    cli(&["proof", "receipts/a/order.json"], 3);
    let out = cli(
        &[
            "proof",
            "receipts/a/order.json",
            "--proof",
            "receipts/a/proof.json",
        ],
        2,
    );
    assert_eq!(json_output(&out)["error"], "NO_POLICY");

    for path in [
        manifest_path,
        proof_path,
        rendered,
        packaged,
        approval_path,
        invalid_order,
        source_paths[0].clone(),
        source_paths[1].clone(),
        source_paths[2].clone(),
    ] {
        let _ = fs::remove_file(path);
    }
}

#[test]
fn arrange_and_verify_arrangement_commands_work_offline() {
    let packed = packed_arrangement();
    let manifest = repo_file("receipts/arrangement/manifest.json");
    let proof = repo_file("receipts/arrangement/proof.json");
    let model: Value = serde_json::from_slice(&manifest).unwrap();
    let recipe_bytes = hex::decode(model["edition"]["recipe"].as_str().unwrap()).unwrap();
    let arrangement = Arrangement::parse(&recipe_bytes).unwrap();
    let sources = stemproof_package::multitrack::unpack_sources(&packed).unwrap();
    let (_, expected_clipped) = arrangement.render(&sources).unwrap();

    let recipe_path = temporary("arrange.recipe");
    let packed_path = temporary("arrange.sources");
    let master_path = temporary("arrange.wav");
    let sidecar_path = temporary("arrange.stpf");
    fs::write(&recipe_path, &recipe_bytes).unwrap();
    fs::write(&packed_path, &packed).unwrap();
    let sidecar = Sidecar::encode(&manifest, &packed, &proof).unwrap();
    fs::write(&sidecar_path, sidecar).unwrap();

    let out = cli(
        &[
            "arrange",
            recipe_path.to_str().unwrap(),
            "--sources",
            packed_path.to_str().unwrap(),
            "--out",
            master_path.to_str().unwrap(),
        ],
        0,
    );
    let report = json_output(&out);
    assert_eq!(report["frames"], arrangement.frames);
    assert_eq!(report["clipped"], expected_clipped);

    let out = cli(
        &[
            "verify-arrangement",
            master_path.to_str().unwrap(),
            "--backup",
            sidecar_path.to_str().unwrap(),
            "--brief",
            "receipts/arrangement/brief.json",
            "--policy",
            "receipts/arrangement/policy.json",
            "--validators",
            "trust/validators.toml",
        ],
        0,
    );
    let report = json_output(&out);
    assert_eq!(report["verified"], true);
    assert_eq!(report["ledger"], 6334243);
    cli(
        &[
            "verify-arrangement",
            master_path.to_str().unwrap(),
            "--brief",
            "receipts/arrangement/brief.json",
            "--policy",
            "receipts/arrangement/policy.json",
            "--validators",
            "trust/validators.toml",
        ],
        3,
    );
    cli(
        &["verify-arrangement", "receipts/arrangement/manifest.json"],
        3,
    );
    let out = cli(
        &[
            "verify-arrangement",
            master_path.to_str().unwrap(),
            "--backup",
            recipe_path.to_str().unwrap(),
            "--brief",
            "receipts/arrangement/brief.json",
            "--policy",
            "receipts/arrangement/policy.json",
            "--validators",
            "trust/validators.toml",
        ],
        1,
    );
    assert_eq!(json_output(&out)["error"], "BAD_STPF");

    for path in [recipe_path, packed_path, master_path, sidecar_path] {
        let _ = fs::remove_file(path);
    }
}

#[test]
fn decision_command_reports_pass_unknown_and_fail() {
    let receipt_path = temporary("decision-receipt.json");
    let keys_path = temporary("decision-keys.json");
    let audio_path = temporary("decision-audio.wav");
    fs::write(&receipt_path, RECEIPT).unwrap();
    fs::write(&keys_path, KEYS).unwrap();
    fs::write(&audio_path, b"preview").unwrap();

    let out = cli(
        &[
            "decision",
            receipt_path.to_str().unwrap(),
            "--keys",
            keys_path.to_str().unwrap(),
        ],
        2,
    );
    assert_eq!(json_output(&out)["overall"], "unknown");

    let out = cli(
        &[
            "decision",
            receipt_path.to_str().unwrap(),
            "--keys",
            keys_path.to_str().unwrap(),
            "--audio",
            audio_path.to_str().unwrap(),
        ],
        0,
    );
    assert_eq!(json_output(&out)["overall"], "pass");

    let out = cli(
        &[
            "decision",
            receipt_path.to_str().unwrap(),
            "--audio",
            audio_path.to_str().unwrap(),
        ],
        2,
    );
    let report = json_output(&out);
    assert_eq!(report["overall"], "unknown");
    assert_eq!(report["service"], "unknown");

    let mut tampered: Value = serde_json::from_str(RECEIPT).unwrap();
    tampered["serviceSignature"] = json!("00".repeat(64));
    let bad_receipt = temporary("decision-bad.json");
    fs::write(&bad_receipt, tampered.to_string()).unwrap();
    let out = cli(
        &[
            "decision",
            bad_receipt.to_str().unwrap(),
            "--keys",
            keys_path.to_str().unwrap(),
            "--audio",
            audio_path.to_str().unwrap(),
        ],
        1,
    );
    assert_eq!(json_output(&out)["overall"], "fail");
    let invalid_receipt = temporary("decision-invalid.json");
    fs::write(&invalid_receipt, "{}").unwrap();
    let out = cli(&["decision", invalid_receipt.to_str().unwrap()], 1);
    assert_eq!(json_output(&out)["error"], "INVALID_RECEIPT");

    for path in [
        receipt_path,
        keys_path,
        audio_path,
        bad_receipt,
        invalid_receipt,
    ] {
        let _ = fs::remove_file(path);
    }
}

#[test]
fn global_usage_help_brief_and_policy_errors() {
    let help = cli(&["--help"], 0);
    assert!(String::from_utf8_lossy(&help.stdout).contains("Usage:"));
    let help = cli(&["verify", "--help"], 0);
    assert!(String::from_utf8_lossy(&help.stdout).contains("Usage:"));
    cli(&["verify", "--bad"], 3);
    cli(&["verify", ""], 3);
    cli(&["nope", "file"], 3);
    cli(&["decision"], 3);

    let huge = temporary("huge.json");
    fs::write(&huge, vec![b' '; stemproof_package::limits::RECORD + 1]).unwrap();
    let out = cli(&["decision", huge.to_str().unwrap()], 1);
    assert_eq!(json_output(&out)["error"], "LIMIT");
    let _ = fs::remove_file(huge);

    let brief_out = temporary("bad-brief.json");
    let src: Value = serde_json::from_slice(&repo_file("briefs/a.json")).unwrap();
    let out = cli(
        &[
            "brief",
            "create",
            "--campaign",
            src["campaignId"].as_str().unwrap(),
            "--recipient",
            src["recipientId"].as_str().unwrap(),
            "--label",
            src["label"].as_str().unwrap(),
            "--use-code",
            "2",
            "--use-at",
            src["useAt"].as_str().unwrap(),
            "--out",
            brief_out.to_str().unwrap(),
        ],
        1,
    );
    assert_eq!(json_output(&out)["error"], "BAD_BRIEF");
    assert!(!brief_out.exists());

    cli(
        &[
            "policy",
            "check",
            "--policy",
            "trust/policy.json",
            "--validators",
            "trust/validators.toml",
            "--out",
            brief_out.to_str().unwrap(),
        ],
        3,
    );
    cli(
        &["policy", "bogus", "--validators", "trust/validators.toml"],
        3,
    );
}
