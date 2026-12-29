use stemproof_verification::{review::review, zk};

const VALIDATORS: &[u8] = include_bytes!("../../../fixtures/trust/validators.toml");
const POLICY: &[u8] = include_bytes!("../../../fixtures/trust/v4-policy.json");

#[test]
fn plonk_requires_the_enrolled_key_statement_and_certificate() {
    let winter = include_bytes!("../../../fixtures/orbit/compliance/winter.stpf");
    let spring = include_bytes!("../../../fixtures/orbit/compliance/spring.stpf");
    let winter_brief = include_str!("../../../fixtures/orbit/compliance/winter.txt").trim();
    let spring_brief = include_str!("../../../fixtures/orbit/compliance/spring.txt").trim();
    let check = |data: &[u8], brief: &str| zk::review(data, brief, POLICY, VALIDATORS);
    for (file, brief, wrong) in [
        (winter.as_slice(), winter_brief, spring_brief),
        (spring.as_slice(), spring_brief, winter_brief),
    ] {
        assert_eq!(check(file, brief).reason, "ZK_PROOF_MATCH");
        assert_eq!(check(file, wrong).reason, "ZK_INPUT_MISMATCH");
        for n in [0, 4, 708, 1219, 1220, file.len() - 1] {
            assert_eq!(check(&file[..n], brief).status, "fail");
        }
        for n in [
            0, 4, 36, 68, 100, 132, 164, 196, 228, 260, 292, 324, 356, 388, 420, 452, 1028, 1219,
        ] {
            let mut bad = file.to_vec();
            bad[n] ^= 1;
            assert_eq!(check(&bad, brief).status, "fail");
        }
    }
    let mixed = [&winter[..1220], &spring[1220..]].concat();
    assert_eq!(check(&mixed, winter_brief).status, "fail");
    let mut renamed: serde_json::Value = serde_json::from_slice(POLICY).unwrap();
    renamed["epoch"] = "unknown".into();
    let policy = serde_json::to_vec(&renamed).unwrap();
    assert_eq!(
        zk::review(winter, winter_brief, &policy, VALIDATORS).status,
        "fail"
    );
}

#[test]
fn plonk_checkout_public_masters_retain_independent_settlement() {
    let read = |f: &str| {
        std::fs::read(format!(
            "{}/../../fixtures/orbit/{f}",
            env!("CARGO_MANIFEST_DIR")
        ))
        .unwrap()
    };
    let policy = read("trust/policy.json");
    let a = read("masters/a.wav");
    let b = read("masters/b.wav");
    assert_eq!(&a[44..44 + 720000 * 4], &b[44..44 + 720000 * 4]);
    let brief_a = read("briefs/a.json");
    let brief_b = read("briefs/b.json");
    for (wav, right, wrong) in [
        (&a, &brief_a, &brief_b),
        (&b, &brief_b, &brief_a),
        (&read("masters/recut.wav"), &brief_a, &brief_b),
    ] {
        let check = |brief| review(wav, None, brief, &policy, VALIDATORS);
        let ok = check(right);
        let mismatch = check(wrong);
        assert!(ok.context.tx_hash.is_some());
        assert_eq!(ok.context.tx_hash, mismatch.context.tx_hash);
        assert_eq!(ok.context.transfers.unwrap().len(), 3);
        assert_eq!(serde_json::to_value(ok.overall).unwrap(), "pass");
        assert!(
            mismatch
                .findings
                .iter()
                .any(|f| f.reason.as_str() == "CAMPAIGN_MISMATCH")
        );
    }
    let side = read("masters/a.stpf");
    let clash = review(&b, Some(&side), &brief_b, &policy, VALIDATORS);
    assert!(
        clash
            .findings
            .iter()
            .any(|f| f.reason.as_str() == "AMBIGUOUS_EVIDENCE")
    );
}
