use std::fs::read;
use stemproof_package::{evidence::Evidence, riff};
use stemproof_verification::{delivery::Inputs, permissions::Delivery};

fn file(path: &str) -> Vec<u8> {
    read(format!("../../fixtures/{path}")).unwrap()
}

#[test]
fn delivery_inspects_authorizes_and_writes_exact_artifacts() {
    let master = file("masters/a.wav");
    let (pcm, payload) = riff::read(&master).unwrap();
    let payload = payload.unwrap();
    let evidence = Evidence::parse(payload).unwrap();
    let brief = file("briefs/a.json");
    let policy = file("trust/policy.json");
    let validators = file("trust/validators.toml");
    let inputs = Inputs {
        evidence: Evidence {
            manifest: evidence.manifest,
            sources: evidence.sources,
            proof: evidence.proof,
        },
        brief: &brief,
        policy: &policy,
        validators: &validators,
    };
    let decision = inputs.inspect().unwrap();
    assert!(decision.ready_to_sign);
    assert!(decision.listening);
    assert!(decision.private);
    assert!(decision.backup);
    assert!(decision.blockers.is_empty());

    assert_eq!(
        inputs.write(Delivery::Listening).unwrap(),
        file("masters/stripped.wav")
    );
    assert_eq!(inputs.write(Delivery::Private).unwrap(), master);
    assert_eq!(
        inputs.write(Delivery::Backup).unwrap(),
        file("masters/a.stpf")
    );
    let _ = pcm;

    // Recipient mismatch blocks handoff but still allows a listening copy.
    let mut brief_value: serde_json::Value = serde_json::from_slice(&brief).unwrap();
    brief_value["recipientId"] = serde_json::json!("00".repeat(32));
    let recipient_brief = serde_json::to_vec(&brief_value).unwrap();
    let listening_only = Inputs {
        evidence: Evidence {
            manifest: evidence.manifest,
            sources: evidence.sources,
            proof: evidence.proof,
        },
        brief: &recipient_brief,
        policy: &policy,
        validators: &validators,
    };
    let decision = listening_only.inspect().unwrap();
    assert!(decision.ready_to_sign);
    assert!(decision.listening);
    assert!(!decision.private);
    assert!(!decision.backup);
    assert!(
        decision
            .blockers
            .iter()
            .any(|f| f.reason.as_str() == "RECIPIENT_MISMATCH")
    );
    assert_eq!(
        listening_only.write(Delivery::Listening).unwrap(),
        file("masters/stripped.wav")
    );
    assert_eq!(
        listening_only.write(Delivery::Private).unwrap_err(),
        "DELIVERY_BLOCKED"
    );
    assert_eq!(
        listening_only.write(Delivery::Backup).unwrap_err(),
        "DELIVERY_BLOCKED"
    );
}

#[test]
fn delivery_blocks_tampered_or_incomplete_inputs() {
    let master = file("masters/a.wav");
    let (_, payload) = riff::read(&master).unwrap();
    let payload = payload.unwrap();
    let evidence = Evidence::parse(payload).unwrap();
    let brief = file("briefs/a.json");
    let policy = file("trust/policy.json");
    let validators = file("trust/validators.toml");
    let inspect = |manifest: &[u8],
                   sources: [&[u8]; 3],
                   proof: &[u8],
                   brief: &[u8],
                   policy: &[u8],
                   validators: &[u8]| {
        let inputs = Inputs {
            evidence: Evidence {
                manifest,
                sources,
                proof,
            },
            brief,
            policy,
            validators,
        };
        (inputs.inspect(), inputs.write(Delivery::Listening))
    };

    // Oversized proof is rejected before parsing.
    let big_proof = vec![0u8; (20 << 20) + 1];
    let (result, write) = inspect(
        evidence.manifest,
        evidence.sources,
        &big_proof,
        &brief,
        &policy,
        &validators,
    );
    assert_eq!(result.err(), Some("FIELD_LIMIT"));
    assert_eq!(write.unwrap_err(), "FIELD_LIMIT");

    // Malformed manifest and brief fail directly.
    let (result, write) = inspect(
        b"{}",
        evidence.sources,
        evidence.proof,
        &brief,
        &policy,
        &validators,
    );
    assert!(result.is_err());
    assert!(write.is_err());
    let (result, write) = inspect(
        evidence.manifest,
        evidence.sources,
        evidence.proof,
        b"{}",
        &policy,
        &validators,
    );
    assert!(result.is_err());
    assert!(write.is_err());

    // Wrong source audio is a blocker and blocks every write.
    let mut bad_source = evidence.sources[0].to_vec();
    bad_source[0] ^= 1;
    let sources = [
        bad_source.as_slice(),
        evidence.sources[1],
        evidence.sources[2],
    ];
    let (result, write) = inspect(
        evidence.manifest,
        sources,
        evidence.proof,
        &brief,
        &policy,
        &validators,
    );
    let decision = result.unwrap();
    assert!(!decision.ready_to_sign && !decision.private);
    assert!(
        decision
            .blockers
            .iter()
            .any(|f| f.reason.as_str() == "SOURCE_MISMATCH")
    );
    assert_eq!(write.unwrap_err(), "DELIVERY_BLOCKED");

    // Wrong campaign blocks scope decisions.
    let (result, write) = inspect(
        evidence.manifest,
        evidence.sources,
        evidence.proof,
        &file("briefs/b.json"),
        &policy,
        &validators,
    );
    let decision = result.unwrap();
    assert!(!decision.ready_to_sign);
    assert!(
        decision
            .blockers
            .iter()
            .any(|f| f.reason.as_str() == "CAMPAIGN_MISMATCH")
    );
    assert_eq!(write.unwrap_err(), "DELIVERY_BLOCKED");

    // Missing or wrong policy and validators block settlement.
    for (policy_bytes, validators_bytes) in [
        (b"".as_slice(), validators.as_slice()),
        (policy.as_slice(), b"{}".as_slice()),
        (b"{}".as_slice(), validators.as_slice()),
    ] {
        let (result, write) = inspect(
            evidence.manifest,
            evidence.sources,
            evidence.proof,
            &brief,
            policy_bytes,
            validators_bytes,
        );
        let decision = result.unwrap();
        assert!(!decision.ready_to_sign);
        assert!(!decision.blockers.is_empty());
        assert_eq!(write.unwrap_err(), "DELIVERY_BLOCKED");
    }

    // A tampered edition signature is reported and blocks delivery.
    let mut manifest: serde_json::Value = serde_json::from_slice(evidence.manifest).unwrap();
    manifest["edition"]["signature"] = serde_json::json!("00".repeat(64));
    let bad_manifest = serde_json::to_vec(&manifest).unwrap();
    let (result, write) = inspect(
        &bad_manifest,
        evidence.sources,
        evidence.proof,
        &brief,
        &policy,
        &validators,
    );
    let decision = result.unwrap();
    assert!(!decision.listening && !decision.private && !decision.backup);
    assert!(
        decision
            .blockers
            .iter()
            .any(|f| f.reason.as_str() == "BAD_EDITION_SIGNATURE")
    );
    assert_eq!(write.unwrap_err(), "DELIVERY_BLOCKED");

    // A wrong master digest (rendered audio changed by a valid recipe) blocks.
    let mut manifest: serde_json::Value = serde_json::from_slice(evidence.manifest).unwrap();
    manifest["edition"]["masterDigest"] = serde_json::json!("00".repeat(32));
    let bad_master = serde_json::to_vec(&manifest).unwrap();
    let (result, write) = inspect(
        &bad_master,
        evidence.sources,
        evidence.proof,
        &brief,
        &policy,
        &validators,
    );
    let decision = result.unwrap();
    assert!(
        decision
            .blockers
            .iter()
            .any(|f| f.reason.as_str() == "MASTER_MISMATCH")
    );
    assert_eq!(write.unwrap_err(), "DELIVERY_BLOCKED");

    // Bad proof bytes block settlement.
    let (result, write) = inspect(
        evidence.manifest,
        evidence.sources,
        b"{}",
        &brief,
        &policy,
        &validators,
    );
    let decision = result.unwrap();
    assert!(!decision.ready_to_sign);
    assert_eq!(write.unwrap_err(), "DELIVERY_BLOCKED");
}
