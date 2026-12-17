use serde_json::{Value, json};
use stemproof_package::{digest::*, grant::*, scalars::*, signatures::*};
fn cases() -> Vec<Value> {
    serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap()
}
#[test]
fn answers() {
    for c in cases() {
        let m = &c["manifest"];
        let p: Purchase = serde_json::from_value(m["purchase"].clone()).unwrap();
        let t: [Terms; 3] = serde_json::from_value(m["privateTerms"].clone()).unwrap();
        validate(&p, &t).unwrap();
        let d = order(&p);
        let expected = |label: &str, i: usize| -> Hash {
            serde_json::from_value(
                c["vectors"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .filter(|v| v["label"] == label)
                    .nth(i)
                    .unwrap()["digest"]
                    .clone(),
            )
            .unwrap()
        };
        assert_eq!(d, expected("order", 0));
        for (i, term) in t.iter().enumerate() {
            assert_eq!(terms(term), expected("terms", i));
            assert_eq!(item(&p, &p.items[i]), expected("item", i));
            assert_eq!(
                standing_grant(&p, &p.items[i]),
                expected("standing_grant", i)
            );
        }
        verify_standing_grants(&p).unwrap();
        let mut changed = p.clone();
        changed.items[2].price.0 += 1;
        assert_ne!(order(&changed), d);
        verify_standing_grants(&changed).unwrap();
        changed.items[1].agreement_digest.0[0] ^= 1;
        assert_eq!(verify_standing_grants(&changed), Err(1));
    }
}
#[test]
fn reject_ambiguous() {
    let m = &cases()[1]["manifest"];
    let bad = |x: &Value| -> bool {
        let Ok(p) = serde_json::from_value::<Purchase>(x["purchase"].clone()) else {
            return true;
        };
        let Ok(t) = serde_json::from_value::<[Terms; 3]>(x["privateTerms"].clone()) else {
            return true;
        };
        validate(&p, &t).is_err()
    };
    for (field, value) in [
        ("slot", json!(1)),
        ("price", json!("01")),
        ("price", json!("18446744073709551616")),
        ("source", json!("AA")),
        ("unknown", json!(0)),
        ("payee", json!("G".repeat(56))),
        ("price", json!(-1)),
    ] {
        let mut x = m.clone();
        x["purchase"]["items"][0][field] = value;
        assert!(bad(&x), "{field}");
    }
    let t = &m["privateTerms"][0];
    for (field, value) in [
        ("flags", json!(256)),
        ("agreement", json!("changed")),
        ("initialRecipe", json!("01")),
        ("initialRecipe", json!(null)),
        ("initialRecipe", json!("ff".repeat(57))),
    ] {
        let mut x = m.clone();
        x["privateTerms"][0][field] = value;
        assert!(bad(&x));
    }
    let mut x = t.clone();
    x.as_object_mut().unwrap().remove("initialRecipe");
    assert!(serde_json::from_value::<Terms>(x).is_err());
    let duplicate = t.to_string().replacen("{", "{\"flags\":63,", 1);
    assert!(serde_json::from_str::<Terms>(&duplicate).is_err());
    assert!(serde_json::from_str::<Schema>("\"stemproof/manifest/3\"").is_err());
}

#[test]
fn wav_sources() {
    for path in ["drums", "bass", "keys"] {
        let mut w = std::fs::read(format!("../../fixtures/audio/{path}.wav")).unwrap();
        assert_eq!(stemproof_package::wav::source(&w).unwrap().frames(), 720000);
        w.pop();
        assert!(stemproof_package::wav::source(&w).is_err());
    }
}
