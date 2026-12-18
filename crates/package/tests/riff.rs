use stemproof_package::{evidence::*, manifest::*, riff::*};
#[test]
fn golden() {
    let b = write(&[0; 4], None).unwrap();
    assert_eq!(
        hex::encode(&b),
        "524946462800000057415645666d7420100000000100020080bb000000ee020004001000646174610400000000000000"
    );
    for i in [0, 4, 8, 16, 20, 22, 24, 28, 32, 34, 40] {
        let mut x = b.clone();
        x[i] ^= 1;
        assert!(read(&x).is_err())
    }
    for i in 0..b.len() {
        assert!(read(&b[..i]).is_err())
    }
    let mut b = write(&[0; 4], Some(&[1])).unwrap();
    assert_eq!(read(&b).unwrap().1, Some(&[1][..]));
    for extra in [&b[36..48], &b[48..], b"JUNK\xff\xff\xff\xff", b"X"] {
        let mut x = b.clone();
        x.extend(extra);
        let n = x.len() as u32 - 8;
        x[4..8].copy_from_slice(&n.to_le_bytes());
        assert!(read(&x).is_err());
    }
    *b.last_mut().unwrap() = 1;
    assert!(read(&b).is_err());
}
#[test]
fn containers() {
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    for c in cases.as_array().unwrap() {
        let raw = c["manifest"].to_string();
        let m = Manifest::decode(raw.as_bytes()).unwrap();
        assert_eq!(
            serde_json::from_slice::<serde_json::Value>(&m.encode().unwrap()).unwrap(),
            c["manifest"]
        );
        assert!(
            Manifest::decode(
                raw.replacen("{", "{\"schema\":\"stemproof/manifest/2\",", 1)
                    .as_bytes()
            )
            .is_err()
        );
        let e = Evidence {
            manifest: raw.as_bytes(),
            sources: [&[0, 0]; 3],
            proof: b"{}",
        };
        let mut data = e.encode().unwrap();
        assert_eq!(Evidence::parse(&data).unwrap().manifest, e.manifest);
        for i in [0, 4, 6, 10, data.len() - 1] {
            assert!(Evidence::parse(&data[..i]).is_err())
        }
        data.push(0);
        assert!(Evidence::parse(&data).is_err());
        data[6..10].fill(255);
        assert!(Evidence::parse(&data).is_err());
    }
}
#[test]
fn exact_bounds() {
    let mut w = write(&[0; 4], None).unwrap();
    for _ in 0..62 {
        w.extend_from_slice(b"JUNK\x01\0\0\0a\0");
    }
    let size = w.len() as u32 - 8;
    w[4..8].copy_from_slice(&size.to_le_bytes());
    assert!(read(&w).is_ok());
    w.extend_from_slice(b"JUNK\0\0\0\0");
    let size = w.len() as u32 - 8;
    w[4..8].copy_from_slice(&size.to_le_bytes());
    assert!(read(&w).is_err());
    assert!(Manifest::decode(&[255]).is_err());
    assert!(Manifest::decode(&vec![32; 131073]).is_err());
    let long = vec![0; stemproof_package::limits::MONO + 1];
    assert!(
        Evidence {
            manifest: b"{}",
            sources: [&long; 3],
            proof: b"{}"
        }
        .encode()
        .is_err()
    );
}
#[test]
fn arrays_cannot_replace_named_objects() {
    let cases: serde_json::Value =
        serde_json::from_str(include_str!("../../../fixtures/vectors/signing.json")).unwrap();
    let m = &cases[0]["manifest"];
    let array = serde_json::json!([m["schema"], m["purchase"], m["privateTerms"], m["edition"]]);
    assert!(Manifest::decode(array.to_string().as_bytes()).is_err());
}

#[test]
fn full_length_private_package_round_trip() {
    let (_, embedded) = read(include_bytes!("../../../fixtures/masters/a.wav")).unwrap();
    let original = Evidence::parse(embedded.unwrap()).unwrap();
    let source = vec![1; stemproof_package::limits::MONO];
    let master = vec![3; source.len() * 2];
    let evidence = Evidence {
        manifest: original.manifest,
        sources: [&source; 3],
        proof: original.proof,
    }
    .encode()
    .unwrap();
    let wav = write(&master, Some(&evidence)).unwrap();
    // The master plus three source tracks already exceed a single 42 MiB object.
    assert!(wav.len() > 42 << 20);
    assert!(wav.len() <= stemproof_package::limits::WAV);
    let (pcm, embedded) = read(&wav).unwrap();
    assert_eq!(pcm, master);
    assert_eq!(
        Evidence::parse(embedded.unwrap()).unwrap().sources,
        [&source[..]; 3]
    );
}
