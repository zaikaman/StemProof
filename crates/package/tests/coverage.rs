use stellar_strkey::ed25519::PublicKey;
use stemproof_audio::arrangement::{
    Arrangement, MAX_RECIPE, MAX_SOURCE_BYTES, MAX_SOURCES, Source,
};
use stemproof_package::{
    digest,
    evidence::Evidence,
    grant::{self, LicenseOrder, RecordingGrant, StandingGrantInput, Terms},
    limits, listening,
    multitrack::{Manifest, Sidecar, unpack_sources},
    private, riff,
    scalars::*,
    sidecar, signatures, wav,
};

fn file(path: &str) -> Vec<u8> {
    std::fs::read(format!("../../fixtures/{path}")).unwrap()
}

fn packed() -> Vec<u8> {
    let catalog: serde_json::Value =
        serde_json::from_slice(&file("arrangement-catalog.json")).unwrap();
    let rows = catalog.as_array().unwrap();
    let mut out = vec![rows.len() as u8];
    for row in rows {
        let wav_bytes = file(row["audio"].as_str().unwrap());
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

fn base() -> (serde_json::Value, Vec<u8>, Vec<u8>, Vec<u8>) {
    let value: serde_json::Value =
        serde_json::from_slice(&file("receipts/arrangement/manifest.json")).unwrap();
    let manifest = serde_json::to_vec(&value).unwrap();
    let packed = packed();
    let proof = file("receipts/arrangement/proof.json");
    (value, manifest, packed, proof)
}

fn raw_sidecar(manifest: &[u8], packed: &[u8], proof: &[u8]) -> Vec<u8> {
    let mut out = b"STPF\x02".to_vec();
    out.extend((manifest.len() as u32).to_le_bytes());
    out.extend(manifest);
    out.extend(packed);
    out.extend((proof.len() as u32).to_le_bytes());
    out.extend(proof);
    out
}

fn parse_manifest(value: &serde_json::Value) -> Manifest {
    serde_json::from_value(value.clone()).unwrap()
}

#[test]
fn manifest_validation_covers_all_fault_classes() {
    let (value, _, packed, _proof) = base();
    let base_manifest = parse_manifest(&value);
    let sources = unpack_sources(&packed).unwrap();
    assert_eq!(sources.len(), 4);
    base_manifest.validate(&sources).unwrap();

    let recipe = base_manifest.recipe().unwrap();
    assert_eq!(recipe.kind, 0);
    assert_eq!(recipe.sources, 4);

    let bad = |f: &dyn Fn(&mut serde_json::Value)| -> Result<(), &'static str> {
        let mut v = value.clone();
        f(&mut v);
        serde_json::from_value::<Manifest>(v)
            .unwrap()
            .validate(&sources)
    };
    let recipe_of = |f: &dyn Fn(&mut serde_json::Value)| -> Result<Arrangement, &'static str> {
        let mut v = value.clone();
        f(&mut v);
        parse_manifest(&v).recipe()
    };

    assert_eq!(
        recipe_of(&|v| v["schema"] = serde_json::json!("stemproof/manifest/2")).err(),
        Some("BAD_MANIFEST")
    );
    assert_eq!(
        recipe_of(&|v| {
            v["edition"]["recipe"] =
                serde_json::json!(v["edition"]["recipe"].as_str().unwrap().to_uppercase())
        })
        .err(),
        Some("BAD_MANIFEST")
    );
    assert_eq!(
        recipe_of(&|v| v["edition"]["recipe"] = serde_json::json!("0".repeat(2 * MAX_RECIPE + 2)))
            .err(),
        Some("BAD_MANIFEST")
    );
    assert_eq!(
        recipe_of(&|v| v["edition"]["recipe"] = serde_json::json!("zz")).err(),
        Some("BAD_RECIPE")
    );
    assert_eq!(
        recipe_of(&|v| v["edition"]["recipe"] = serde_json::json!("00")).err(),
        Some("RECIPE_VERSION")
    );
    assert_eq!(
        recipe_of(&|v| {
            v["privateTerms"].as_array_mut().unwrap().pop();
        })
        .err(),
        Some("SOURCE_COUNT")
    );
    assert_eq!(
        recipe_of(&|v| {
            v["purchase"]["items"].as_array_mut().unwrap().pop();
        })
        .err(),
        Some("SOURCE_COUNT")
    );

    // Public purchase validation rejects empty, invalid and self-owned-only items.
    let invalid = |f: &dyn Fn(&mut serde_json::Value)| -> Result<(), &'static str> {
        let mut v = value.clone();
        f(&mut v);
        parse_manifest(&v).validate(&sources)
    };
    assert_eq!(
        invalid(&|v| v["purchase"]["items"] = serde_json::json!([])).err(),
        Some("INVALID_ITEMS")
    );
    assert_eq!(
        invalid(&|v| v["purchase"]["items"][0]["price"] = serde_json::json!("0")).err(),
        Some("INVALID_ITEMS")
    );
    assert_eq!(
        invalid(&|v| v["purchase"]["items"][1]["grantedFlags"] = serde_json::json!(1023)).err(),
        Some("INVALID_ITEMS")
    );
    assert_eq!(
        invalid(&|v| {
            let payer = v["purchase"]["payer"].clone();
            for row in v["purchase"]["items"].as_array_mut().unwrap() {
                row["payee"] = payer.clone();
                row["price"] = serde_json::json!("0");
            }
        })
        .err(),
        Some("INVALID_ITEMS")
    );

    // A 1024 marker requires a self-signed item at min price with all allowed flags.
    let marker = |mut v: serde_json::Value| {
        let item = &mut v["purchase"]["items"][0];
        item["allowedFlags"] = serde_json::json!(1024 + 63);
        item["grantedFlags"] = serde_json::json!(63);
        item["price"] = item["minPrice"].clone();
        let musician = hex::decode(item["musician"].as_str().unwrap()).unwrap();
        let key: [u8; 32] = musician.try_into().unwrap();
        item["payee"] = serde_json::json!(format!("{}", PublicKey(key)));
        v
    };
    let mut marker_value = marker(value.clone());
    marker_value["purchase"]["items"][0]["grantedFlags"] = serde_json::json!(62);
    assert_eq!(
        parse_manifest(&marker_value).validate(&sources).err(),
        Some("INVALID_ITEMS")
    );
    let mut marker_value = marker(value.clone());
    marker_value["purchase"]["items"][0]["price"] = serde_json::json!("20000001");
    assert_eq!(
        parse_manifest(&marker_value).validate(&sources).err(),
        Some("INVALID_ITEMS")
    );
    let mut marker_value = marker(value.clone());
    marker_value["purchase"]["items"][0]["payee"] = value["purchase"]["payer"].clone();
    assert_eq!(
        parse_manifest(&marker_value).validate(&sources).err(),
        Some("INVALID_ITEMS")
    );
    let marker_value = marker(value.clone());
    assert_eq!(
        parse_manifest(&marker_value).validate(&sources).err(),
        Some("TERMS_CHANGED")
    );

    // Source digest and length must match the recipe and purchase.
    let mut short = sources.to_vec();
    short[0] = Source::new(&[0, 0, 255, 255], 1).unwrap();
    assert_eq!(base_manifest.validate(&short).err(), Some("SOURCE_LENGTH"));
    let same_length = vec![0u8; 720_000 * 2];
    let mut changed = sources.to_vec();
    changed[0] = Source::new(&same_length, 1).unwrap();
    assert_eq!(
        base_manifest.validate(&changed).err(),
        Some("SOURCE_MISMATCH")
    );

    // Locked arrangement commitment mismatch and unsupported kind.
    assert_eq!(
        bad(&|v| v["privateTerms"][0]["flags"] = serde_json::json!(863 & !64)).err(),
        Some("ARRANGEMENT_MISMATCH")
    );
    let mut locked_kind = value.clone();
    locked_kind["privateTerms"][0]["flags"] = serde_json::json!(863 & !64);
    let mut recipe_bytes = hex::decode(locked_kind["edition"]["recipe"].as_str().unwrap()).unwrap();
    recipe_bytes[1] = 1;
    locked_kind["edition"]["recipe"] = serde_json::json!(hex::encode(recipe_bytes));
    assert_eq!(
        parse_manifest(&locked_kind).validate(&sources).err(),
        Some("ARRANGEMENT_MISMATCH")
    );

    // Locked arrangement with commitment passes the recipe check and fails later.
    let mut locked_terms = value.clone();
    let recipe_bytes = hex::decode(locked_terms["edition"]["recipe"].as_str().unwrap()).unwrap();
    let recipe = Arrangement::parse(&recipe_bytes).unwrap();
    let commitment = digest::versioned(true, "arrangement", &[&recipe.encode().unwrap()]);
    for i in 0..4 {
        let mut terms: Terms<32> =
            serde_json::from_value(locked_terms["privateTerms"][i].clone()).unwrap();
        terms.flags &= !64;
        terms.initial_recipe = Some(commitment);
        locked_terms["privateTerms"][i]["flags"] = serde_json::json!(terms.flags);
        locked_terms["privateTerms"][i]["initialRecipe"] =
            serde_json::json!(hex::encode(commitment.0));
        locked_terms["purchase"]["items"][i]["grantedFlags"] = serde_json::json!(terms.flags);
        locked_terms["purchase"]["items"][i]["terms"] =
            serde_json::json!(hex::encode(digest::terms_for(&terms, true).0));
    }
    assert_eq!(
        parse_manifest(&locked_terms).validate(&sources).err(),
        Some("BAD_EDITION_SIGNATURE")
    );

    // Wrong editor, changed terms and agreement text.
    assert_eq!(
        bad(&|v| v["privateTerms"][0]["editor"] = serde_json::json!("00".repeat(32))).err(),
        Some("WRONG_EDITOR")
    );
    assert_eq!(
        bad(&|v| v["privateTerms"][0]["agreement"] = serde_json::json!("changed")).err(),
        Some("TERMS_CHANGED")
    );
    assert_eq!(
        bad(&|v| v["privateTerms"][0]["agreement"] = serde_json::json!("bad\u{1f}")).err(),
        Some("TERMS_CHANGED")
    );
    assert_eq!(
        bad(&|v| v["privateTerms"][0]["validFrom"] = serde_json::json!("1")).err(),
        Some("TERMS_CHANGED")
    );
    assert_eq!(
        bad(&|v| v["privateTerms"][0]["validUntil"] = serde_json::json!("1805470858")).err(),
        Some("TERMS_CHANGED")
    );
    assert_eq!(
        bad(&|v| {
            v["privateTerms"][0]["validFrom"] = serde_json::json!("1805470857");
            v["privateTerms"][0]["validUntil"] = serde_json::json!("1805470857");
        })
        .err(),
        Some("TERMS_CHANGED")
    );
    assert_eq!(
        bad(&|v| v["privateTerms"][0]["flags"] = serde_json::json!(862)).err(),
        Some("TERMS_CHANGED")
    );
    assert_eq!(
        bad(&|v| v["privateTerms"][0]["useCode"] = serde_json::json!(2)).err(),
        Some("TERMS_CHANGED")
    );
    assert_eq!(
        bad(&|v| v["privateTerms"][0]["agreement"] = serde_json::json!("")).err(),
        Some("TERMS_CHANGED")
    );

    // Permission and manual-review flags are checked before signatures.
    let permission = |mut v: serde_json::Value| {
        let mut terms: Terms<32> = serde_json::from_value(v["privateTerms"][0].clone()).unwrap();
        terms.flags = 67;
        v["privateTerms"][0]["flags"] = serde_json::json!(terms.flags);
        v["purchase"]["items"][0]["grantedFlags"] = serde_json::json!(terms.flags);
        v["purchase"]["items"][0]["terms"] =
            serde_json::json!(hex::encode(digest::terms_for(&terms, true).0));
        v
    };
    assert_eq!(
        parse_manifest(&permission(value.clone()))
            .validate(&sources)
            .err(),
        Some("PERMISSION_DENIED")
    );

    let mut review = value.clone();
    let mut terms: Terms<32> = serde_json::from_value(review["privateTerms"][0].clone()).unwrap();
    terms.flags = 863 | 128;
    review["privateTerms"][0]["flags"] = serde_json::json!(terms.flags);
    review["purchase"]["items"][0]["allowedFlags"] = serde_json::json!(1023);
    review["purchase"]["items"][0]["grantedFlags"] = serde_json::json!(terms.flags);
    review["purchase"]["items"][0]["terms"] =
        serde_json::json!(hex::encode(digest::terms_for(&terms, true).0));
    assert_eq!(
        parse_manifest(&review).validate(&sources).err(),
        Some("REVIEW_TERMS")
    );

    // Signature failures.
    let mut bad_grant = value.clone();
    bad_grant["purchase"]["items"][0]["grantSignature"] = serde_json::json!("00".repeat(64));
    assert_eq!(
        parse_manifest(&bad_grant).validate(&sources).err(),
        Some("BAD_GRANT")
    );
    let mut bad_edition = value.clone();
    bad_edition["edition"]["signature"] = serde_json::json!("00".repeat(64));
    assert_eq!(
        parse_manifest(&bad_edition).validate(&sources).err(),
        Some("BAD_EDITION_SIGNATURE")
    );
}

#[test]
fn sidecar_encoding_and_decoding_are_bounded() {
    let (_, manifest_bytes, packed, proof) = base();
    let encoded = Sidecar::encode(&manifest_bytes, &packed, &proof).unwrap();
    let decoded = Sidecar::decode(&encoded).unwrap();
    assert_eq!(decoded.sources.len(), 4);
    assert_eq!(decoded.proof, proof.as_slice());
    assert_eq!(decoded.manifest.edition_digest().unwrap().0.len(), 32);

    let manifest_json: serde_json::Value = serde_json::from_slice(&manifest_bytes).unwrap();

    // Raw container faults.
    assert_eq!(Sidecar::decode(b"STPF\x01").err(), Some("BAD_STPF"));
    assert_eq!(Sidecar::decode(b"STPF\x02\x00").err(), Some("TRUNCATED"));
    let mut declared = b"STPF\x02".to_vec();
    declared.extend((limits::RECORD as u32 + 1).to_le_bytes());
    assert_eq!(Sidecar::decode(&declared).err(), Some("FIELD_LIMIT"));
    let mut invalid_record = b"STPF\x02".to_vec();
    invalid_record.extend(2u32.to_le_bytes());
    invalid_record.extend(b"{}");
    assert_eq!(
        Sidecar::decode(&invalid_record).err(),
        Some("INVALID_RECORD")
    );
    let mut bad_recipe = manifest_json.clone();
    bad_recipe["edition"]["recipe"] = serde_json::json!("zz");
    let bad_recipe = serde_json::to_vec(&bad_recipe).unwrap();
    assert_eq!(
        Sidecar::decode(&raw_sidecar(&bad_recipe, &packed, &proof)).err(),
        Some("BAD_RECIPE")
    );

    let no_sources = raw_sidecar(&manifest_bytes, &[0], &proof);
    assert_eq!(Sidecar::decode(&no_sources).err(), Some("SOURCE_COUNT"));
    let too_many_sources = raw_sidecar(&manifest_bytes, &[MAX_SOURCES as u8 + 1], &proof);
    assert_eq!(
        Sidecar::decode(&too_many_sources).err(),
        Some("SOURCE_COUNT")
    );
    let duplicate = {
        let mut out = vec![2u8];
        out.push(1);
        out.extend(4u32.to_le_bytes());
        out.extend([0u8, 0, 255, 255]);
        out.push(1);
        out.extend(4u32.to_le_bytes());
        out.extend([0u8, 0, 255, 255]);
        raw_sidecar(&manifest_bytes, &out, &proof)
    };
    assert_eq!(Sidecar::decode(&duplicate).err(), Some("DUPLICATE_SOURCE"));
    let bad_channels = {
        let mut out = vec![1u8, 3];
        out.extend(4u32.to_le_bytes());
        out.extend([0u8; 4]);
        raw_sidecar(&manifest_bytes, &out, &proof)
    };
    assert_eq!(Sidecar::decode(&bad_channels).err(), Some("CHANNELS"));
    let field_over = {
        let mut out = vec![1u8, 1];
        out.extend((MAX_SOURCE_BYTES as u32 + 1).to_le_bytes());
        raw_sidecar(&manifest_bytes, &out, &proof)
    };
    assert_eq!(Sidecar::decode(&field_over).err(), Some("FIELD_LIMIT"));
    let trailing = raw_sidecar(&manifest_bytes, &packed, &proof);
    assert_eq!(Sidecar::decode(&trailing).err(), None);
    assert_eq!(
        Sidecar::decode(&[trailing.clone(), vec![0]].concat()).err(),
        Some("TRAILING_DATA")
    );
    let truncated_proof = raw_sidecar(&manifest_bytes, &packed, b"");
    assert_eq!(
        Sidecar::decode(&truncated_proof).err(),
        Some("PROOF_INCOMPLETE")
    );
    assert_eq!(unpack_sources(&[0]).err(), Some("SOURCE_COUNT"));
    assert_eq!(unpack_sources(&packed[..3]).err(), Some("TRUNCATED"));
    assert_eq!(
        unpack_sources(&[packed.clone(), vec![0]].concat()).err(),
        Some("TRAILING_DATA")
    );

    // Manifests that fail validation are rejected by decode.
    let mut changed = packed.clone();
    changed[10] ^= 1;
    assert_eq!(
        Sidecar::decode(&raw_sidecar(&manifest_bytes, &changed, &proof)).err(),
        Some("SOURCE_MISMATCH")
    );
    let mut edited = manifest_json.clone();
    edited["privateTerms"][0]["editor"] = serde_json::json!("00".repeat(32));
    let edited = serde_json::to_vec(&edited).unwrap();
    assert_eq!(
        Sidecar::decode(&raw_sidecar(&edited, &packed, &proof)).err(),
        Some("WRONG_EDITOR")
    );

    // Encode limits.
    let big_proof = vec![0u8; limits::PROOF + 1];
    assert_eq!(
        Sidecar::encode(&manifest_bytes, &packed, &big_proof).err(),
        Some("FIELD_LIMIT")
    );
    let big_manifest = vec![b' '; limits::RECORD + 1];
    assert_eq!(
        Sidecar::encode(&big_manifest, &packed, &proof).err(),
        Some("FIELD_LIMIT")
    );
}

#[test]
fn package_writers_wav_and_grant_helpers_are_native() {
    let (_, manifest_bytes, _packed, proof) = base();
    let e = Evidence {
        manifest: &manifest_bytes,
        sources: [&[], &[], &[]],
        proof: &proof,
    };
    assert_eq!(sidecar::write(&e).err(), Some("BAD_MANIFEST"));

    // Canonical mono preview file wraps valid PCM only.
    let pcm = [0u8, 0, 255, 127, 0, 128];
    let wav_file = wav::mono_file(&pcm).unwrap();
    assert_eq!(wav_file.len(), pcm.len() + 44);
    assert_eq!(
        stemproof_package::wav::source(&wav_file).unwrap().bytes(),
        pcm
    );
    assert_eq!(riff::read(&wav_file).err(), Some("BAD_FORMAT"));
    let mut premature_evidence = Vec::new();
    premature_evidence.extend(b"RIFF");
    premature_evidence.extend(0u32.to_le_bytes());
    premature_evidence.extend(b"WAVE");
    premature_evidence.extend(b"fmt ");
    premature_evidence.extend(16u32.to_le_bytes());
    premature_evidence.extend(b"\x01\0\x02\0\x80\xbb\0\0\0\xee\x02\0\x04\0\x10\0");
    premature_evidence.extend(b"stpf");
    premature_evidence.extend(4u32.to_le_bytes());
    premature_evidence.extend([1, 2, 3, 4]);
    premature_evidence.extend(b"data");
    premature_evidence.extend(4u32.to_le_bytes());
    premature_evidence.extend([0; 4]);
    let size = (premature_evidence.len() - 8) as u32;
    premature_evidence[4..8].copy_from_slice(&size.to_le_bytes());
    assert_eq!(riff::read(&premature_evidence).err(), Some("BAD_EVIDENCE"));
    assert_eq!(wav::mono_file(&[]).err(), Some("PCM_LENGTH"));
    assert_eq!(wav::mono_file(&[0, 0, 1]).err(), Some("PCM_LENGTH"));

    // Multi-source grants use the v3 recording digest and private grants bind payer and terms.
    let value: serde_json::Value = serde_json::from_slice(&manifest_bytes).unwrap();
    let base_manifest = parse_manifest(&value);
    let purchase: LicenseOrder = base_manifest.purchase.clone();
    let item = &purchase.items[0];
    let grant = RecordingGrant::new(&purchase, item);
    assert_eq!(grant.digest(), digest::standing_grant(&purchase, item));
    assert_eq!(
        digest::private_grant(&purchase, item),
        digest::versioned(
            true,
            "private_grant",
            &[&grant.digest().0, &purchase.payer.0, &item.terms.0]
        )
    );
    assert!(grant.verify(item.grant_signature).is_ok());
    let recording: RecordingGrant = serde_json::from_value(serde_json::json!({
        "networkId": hex::encode(grant.network_id.0),
        "checkout": grant.checkout.encoded(),
        "nativeSac": grant.native_sac.encoded(),
        "musician": hex::encode(grant.musician.0),
        "payee": grant.payee.encoded(),
        "source": hex::encode(grant.source.0),
        "minPrice": grant.min_price.0.to_string(),
        "allowedFlags": grant.allowed_flags,
        "useCode": grant.use_code,
        "validFrom": grant.valid_from.0.to_string(),
        "validUntil": grant.valid_until.0.to_string(),
        "agreementDigest": hex::encode(grant.agreement_digest.0),
    }))
    .unwrap();
    assert_eq!(recording.digest(), grant.digest());

    // Standing grant input and verification branch for a wallet-account payee.
    let standing = StandingGrantInput::new(&purchase, item);
    assert_eq!(standing.digest().0.len(), 32);
    assert!(standing.verify(item.grant_signature).is_err());
    let mut wallet_item = item.clone();
    wallet_item.payee = Address(item.musician.0).into();
    let wallet_grant = StandingGrantInput::new(&purchase, &wallet_item);
    assert!(wallet_grant.verify(Fixed([0; 64])).is_err());
    let wallet_recording = RecordingGrant::new(&purchase, &wallet_item);
    assert!(wallet_recording.verify(Fixed([0; 64])).is_err());
    let mut regular_item = item.clone();
    regular_item.payee = Address([9; 32]).into();
    let regular = StandingGrantInput::new(&purchase, &regular_item);
    assert!(regular.verify(Fixed([0; 64])).is_err());
    let regular_recording = RecordingGrant::new(&purchase, &regular_item);
    assert!(regular_recording.verify(Fixed([0; 64])).is_err());

    // Signatures verify private grants only for 1024 flags and fail closed otherwise.
    let mut private_item = item.clone();
    private_item.allowed_flags = 2047;
    private_item.grant_signature = Fixed([0; 64]);
    assert!(signatures::verify_standing_grant(&purchase, &private_item).is_err());
    assert!(signatures::verify_standing_grants(&purchase).is_ok());
    let mut broken = purchase.clone();
    broken.items[1].grant_signature = Fixed([0; 64]);
    assert_eq!(signatures::verify_standing_grants(&broken), Err(1));

    // Self-owned items are free and do not count toward the paid total.
    let mut self_owned = purchase.clone();
    for row in self_owned.items.iter_mut() {
        row.payee = self_owned.payer.into();
        row.price = Decimal(0);
    }
    assert_eq!(grant::public(&self_owned), Err("INVALID_ITEMS"));
    let mut mixed = purchase.clone();
    mixed.items[0].payee = mixed.payer.into();
    mixed.items[0].price = Decimal(0);
    assert!(grant::public(&mixed).is_ok());
    let mut self_item = item.clone();
    self_item.payee = purchase.payer.into();
    self_item.price = Decimal(0);
    let terms = Terms {
        salt: Fixed([0; 32]),
        campaign_id: Fixed([0; 32]),
        recipient_id: Fixed([0; 32]),
        editor: Fixed([0; 32]),
        use_code: 1,
        valid_from: Decimal(0),
        valid_until: Decimal(0),
        flags: 0,
        initial_recipe: None,
        agreement: String::new(),
    };
    let _ = self_item.matches_terms(purchase.payer, &terms);
    assert_eq!(limits::json(b"[1,2]", 8, 0).err(), Some("LIMIT"));

    // V1 evidence sidecar writer verifies manifest, proof and sources.
    let master = file("masters/a.wav");
    let (pcm, payload) = riff::read(&master).unwrap();
    let parsed = Evidence::parse(payload.unwrap()).unwrap();
    let parsed = Evidence {
        manifest: parsed.manifest,
        sources: parsed.sources,
        proof: parsed.proof,
    };
    assert!(sidecar::write(&parsed).is_ok());
    let mut changed = pcm.to_vec();
    changed[0] ^= 1;
    assert_eq!(
        private::write(&changed, &parsed).err(),
        Some("MASTER_MISMATCH")
    );
    assert_eq!(listening::write(&[]).err(), Some("PCM_LENGTH"));
    assert_eq!(private::write(&[], &parsed).err(), Some("PCM_LENGTH"));
    let bad_proof = Evidence {
        manifest: parsed.manifest,
        sources: parsed.sources,
        proof: &[],
    };
    assert_eq!(sidecar::write(&bad_proof).err(), Some("PROOF_INCOMPLETE"));
    let mut bad_source = parsed.sources;
    let replaced_source = [0u8, 0, 255, 255];
    bad_source[0] = &replaced_source;
    let wrong_sources = Evidence {
        manifest: parsed.manifest,
        sources: bad_source,
        proof: parsed.proof,
    };
    assert_eq!(
        sidecar::write(&wrong_sources).err(),
        Some("SOURCE_MISMATCH")
    );
    assert_eq!(
        sidecar::write(&Evidence {
            manifest: &manifest_bytes,
            sources: [&[], &[], &[]],
            proof: parsed.proof,
        })
        .err(),
        Some("BAD_MANIFEST")
    );
}
