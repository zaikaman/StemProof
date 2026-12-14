use stemproof_package::{manifest::Manifest, scalars::Fixed};
use stemproof_verification::{campaign::*, reproduce::*};
#[test]
fn independent_findings() {
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    for c in cases.as_array().unwrap() {
        let m = Manifest::decode(c["manifest"].to_string().as_bytes()).unwrap();
        let sources: [&[u8]; 3] = [&[0, 0, 255, 255], &[1, 0, 255, 255], &[2, 0, 255, 255]];
        let mut pcm = [3, 0, 3, 0, 253, 255, 253, 255];
        reproduce(&m, sources, &pcm).unwrap();
        m.edition.verify(&m.purchase).unwrap();
        let mut changed = m.clone();
        changed.edition.master_digest.0[0] ^= 1;
        assert!(changed.edition.verify(&m.purchase).is_err());
        pcm[0] ^= 1;
        assert_eq!(reproduce(&m, sources, &pcm), Err(AudioError::Sample(0, 0)));
        let mut brief = Brief::decode(include_bytes!("../../../fixtures/briefs/a.json")).unwrap();
        brief.campaign_id = m.private_terms[0].campaign_id;
        brief.recipient_id = m.private_terms[0].recipient_id;
        assert_eq!(scope(&m, Some(&brief), [2; 3]), Ok(()));
        brief.campaign_id = Fixed([0; 32]);
        assert_eq!(scope(&m, Some(&brief), [2; 3]), Err("CAMPAIGN_MISMATCH"));
        assert_eq!(scope(&m, None, [2; 3]), Err("NO_BRIEF"));
    }
}
#[test]
fn edition_binds_all_inputs_and_fixed_recipe() {
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let m = Manifest::decode(cases[1]["manifest"].to_string().as_bytes()).unwrap();
    let mut other = m.purchase.clone();
    other.order_id.0[0] ^= 1;
    assert!(m.edition.verify(&other).is_err());
    for field in 0..5 {
        let mut e = m.edition.clone();
        match field {
            0 => e.transaction_hash.0[0] ^= 1,
            1 => e.editor.0[0] ^= 1,
            2 => e.recipe.0[22] ^= 1,
            3 => e.signature.0[63] ^= 1,
            _ => e.master_digest.0[0] ^= 1,
        };
        assert!(e.verify(&m.purchase).is_err());
        assert_eq!(e.matches_initial(&m.private_terms), field != 2);
    }
    let mut changed = m.clone();
    changed.edition.recipe.0[22] = 1;
    assert_eq!(scope(&changed, None, [2; 3]), Err("ARRANGEMENT_MISMATCH"));
    let mut t = m.private_terms.clone();
    t[2].initial_recipe.as_mut().unwrap().0[22] = 1;
    other.items[2].terms = stemproof_package::digest::terms(&t[2]);
    assert_eq!(
        stemproof_package::grant::validate(&other, &t),
        Err("ARRANGEMENT_MISMATCH")
    );
}
#[test]
fn full_length_cue_matches_independent_mix() {
    let sources = ["drums", "bass", "keys"]
        .map(|name| std::fs::read(format!("../../fixtures/audio/{name}.wav")).unwrap());
    let mix = std::fs::read("../../fixtures/audio/mix.wav").unwrap();
    let recipe = stemproof_audio::recipe::Recipe::parse(
        &hex::decode(format!(
            "0100000afc80{}",
            "00000000000afc80000000000001000000".repeat(3)
        ))
        .unwrap(),
    )
    .unwrap();
    let actual = stemproof_audio::render::render(
        sources
            .each_ref()
            .map(|s| stemproof_package::wav::source(s).unwrap()),
        &recipe,
    )
    .unwrap();
    assert_eq!(stemproof_package::riff::write(&actual, None).unwrap(), mix);
}

#[test]
fn real_editions_share_only_the_mix() {
    use stemproof_package::{digest, evidence::Evidence, riff};
    let load = |name: &str| {
        let wav = std::fs::read(format!("../../fixtures/masters/{name}.wav")).unwrap();
        let (pcm, payload) = riff::read(&wav).unwrap();
        let e = Evidence::parse(payload.unwrap()).unwrap();
        let m = Manifest::decode(e.manifest).unwrap();
        reproduce(&m, e.sources, pcm).unwrap();
        let brief =
            Brief::decode(&std::fs::read(format!("../../fixtures/briefs/{name}.json")).unwrap())
                .unwrap();
        scope(&m, Some(&brief), [720000; 3]).unwrap();
        assert_eq!(
            e.proof,
            std::fs::read(format!("../../fixtures/receipts/{name}/proof.json")).unwrap()
        );
        m
    };
    let a = load("a");
    let b = load("b");
    assert_eq!(a.edition.master_digest, b.edition.master_digest);
    assert_eq!(a.edition.recipe, b.edition.recipe);
    assert_ne!(a.edition.transaction_hash, b.edition.transaction_hash);
    assert_ne!(a.edition.digest(&a.purchase), b.edition.digest(&b.purchase));
    assert_ne!(digest::order(&a.purchase), digest::order(&b.purchase));
    for i in 0..3 {
        assert_eq!(a.purchase.items[i].source, b.purchase.items[i].source)
    }
}
