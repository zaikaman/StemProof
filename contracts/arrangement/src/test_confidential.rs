use super::*;
use ed25519_dalek::{Signer, SigningKey};
use soroban_sdk::{Bytes, testutils::Events};

#[test]
fn confidential_private_only_no_plaintext_or_fallback() {
    let f = test::fixture(0);
    let e = &f.e;
    e.mock_all_auths();
    let sk = SigningKey::from_bytes(&[42; 32]);
    let payee = Address::from_payload(
        e,
        soroban_sdk::address_payload::AddressPayload::AccountIdPublicKeyEd25519(
            BytesN::from_array(e, sk.verifying_key().as_bytes()),
        ),
    );
    let mut x = test_assets::grant(&f, &f.asset, 0, &payee, None);
    let payload = Bytes::from_slice(e, b"invalid transfer proof");
    let id = e.crypto().sha256(&payload).to_bytes();
    x.terms = id.clone();
    x.min_price = 0;
    x.price = 0;
    let client = f.client();
    let pay = |item| {
        client.try_checkout_v4(
            &f.payer,
            &id,
            &f.asset,
            &1,
            &soroban_sdk::vec![e, item],
            &Vec::new(e),
            &Some(payload.clone()),
            &None,
        )
    };
    assert_eq!(pay(x.clone()), Err(Ok(Error::AssetNotAllowed)));
    e.as_contract(&f.id, || {
        e.storage()
            .instance()
            .set(&soroban_sdk::symbol_short!("conf"), &f.asset)
    });
    assert_eq!(pay(x.clone()), Err(Ok(Error::InvalidItems)));
    x.allowed_flags |= 1024;
    x.price = 100;
    assert_eq!(pay(x.clone()), Err(Ok(Error::InvalidItems)));
    x.price = 0;
    x.grant_signature = e.as_contract(&f.id, || {
        let grant = hash::standing_grant_v4(e, &f.asset, &x).unwrap();
        let digest = hash::private_grant_digest_v4(e, &grant, &f.payer, &id).unwrap();
        let msg = hash::wallet_private_v4(e, &digest);
        let mut raw = [0; 32];
        msg.copy_into_slice(&mut raw);
        BytesN::from_array(e, &sk.sign(&raw).to_bytes())
    });
    assert_eq!(pay(x), Err(Ok(Error::ConfidentialProofInvalid)));
    assert_eq!(client.settled(&f.payer, &id), None);
    assert!(e.events().all().events().is_empty());
}

// Read-only token, verifier and auditor entries from the transaction's footprint,
// plus both pre-transfer balances from the Testnet transaction metadata.
fn before_transfer(compliance: bool) -> Env {
    use soroban_sdk::xdr::{
        LedgerEntry, LedgerEntryData, LedgerKey, LedgerKeyContractCode, LedgerKeyContractData,
        Limits, ReadXdr, VecM,
    };
    let mut snapshot = Env::default().to_ledger_snapshot();
    snapshot.sequence_number = if compliance { 6_457_896 } else { 6_456_332 };
    let entries = VecM::<LedgerEntry>::from_xdr(
        if compliance {
            include_bytes!("../../../fixtures/compliance/ledger.xdr")
        } else {
            include_bytes!("../../../fixtures/confidential/zk-ledger.xdr")
        },
        Limits::none(),
    )
    .unwrap();
    for entry in entries.iter() {
        let key = match &entry.data {
            LedgerEntryData::ContractData(d) => LedgerKey::ContractData(LedgerKeyContractData {
                contract: d.contract.clone(),
                key: d.key.clone(),
                durability: d.durability,
            }),
            LedgerEntryData::ContractCode(c) => LedgerKey::ContractCode(LedgerKeyContractCode {
                hash: c.hash.clone(),
            }),
            _ => panic!("Unexpected token footprint"),
        };
        snapshot.ledger_entries.push((
            std::boxed::Box::new(key),
            (
                std::boxed::Box::new(entry.clone()),
                Some(snapshot.sequence_number + 10000),
            ),
        ));
    }
    let env = Env::from_ledger_snapshot(snapshot);
    env.cost_estimate().budget().reset_unlimited();
    env
}

/// Replay the Studio transaction through the same checks as checkout. The
/// verification crate independently authenticates these events against SCP.
#[test]
fn signed_testnet_checkout_matches_public_events() {
    replay(
        include_bytes!("../../../fixtures/confidential/zk-studio.conf"),
        None,
    )
}
pub(super) fn replay(data: &[u8], zk: Option<&[u8]>) {
    use soroban_sdk::{
        testutils::Ledger,
        xdr::{ContractEvent, ContractEventBody, Limits, ReadXdr, ScVal},
    };
    let mode = if zk.is_some() { 2 } else { 1 };
    let len = |i| u32::from_be_bytes(data[i..i + 4].try_into().unwrap()) as usize;
    let start = 20 + len(8);
    let end = start + len(12);
    let p: serde_json::Value = serde_json::from_slice(&data[20..start]).unwrap();
    let proof: serde_json::Value = serde_json::from_slice(&data[end..]).unwrap();
    let claim = &proof["claims"][0];
    let e = before_transfer(zk.is_some());
    let addr = |x: &serde_json::Value| Address::from_str(&e, x.as_str().unwrap());
    let raw = |x: &serde_json::Value| hex::decode(x.as_str().unwrap()).unwrap();
    let b = |x: &serde_json::Value| BytesN::<32>::from_array(&e, &raw(x).try_into().unwrap());
    let id = addr(&p["checkout"]);
    let asset = addr(&p["asset"]);
    let payer = addr(&p["payer"]);
    let oid = b(&p["orderId"]);
    let item = &p["items"][0];
    let x = StandingItemV4 {
        slot: item["slot"].as_u64().unwrap() as u32,
        musician: b(&item["musician"]),
        payee: addr(&item["payee"]),
        payee_mux_id: None,
        source: b(&item["source"]),
        min_price: item["minPrice"].as_str().unwrap().parse().unwrap(),
        price: item["price"].as_str().unwrap().parse().unwrap(),
        allowed_flags: item["allowedFlags"].as_u64().unwrap() as u32,
        granted_flags: item["grantedFlags"].as_u64().unwrap() as u32,
        use_code: item["useCode"].as_u64().unwrap() as u32,
        valid_from: item["validFrom"].as_str().unwrap().parse().unwrap(),
        valid_until: item["validUntil"].as_str().unwrap().parse().unwrap(),
        terms: b(&item["terms"]),
        agreement_digest: b(&item["agreementDigest"]),
        grant_signature: BytesN::from_array(&e, &raw(&item["grantSignature"]).try_into().unwrap()),
        pq_key_id: None,
        inline_pq_index: None,
        pq_sig: None,
        wallet_pq_binding_sig: None,
    };
    e.ledger().set_network_id(b(&p["networkId"]).to_array());
    e.ledger().set_timestamp(x.valid_from);
    e.register_at(&id, Checkout, (&addr(&p["nativeSac"]), &asset));
    e.as_contract(&id, || {
        e.storage()
            .instance()
            .set(&soroban_sdk::symbol_short!("conf"), &asset);
    });
    e.mock_all_auths();
    let items = soroban_sdk::vec![&e, x.clone()];
    let transfer = Bytes::from_slice(&e, &data[start..end]);
    let digest = e.as_contract(&id, || {
        validate::confidential(&e, &payer, &oid, &items, &transfer).unwrap();
        validate::grants_v4(&e, &asset, &payer, &items, &Vec::new(&e)).unwrap();
        hash::order_v4_mode(&e, &asset, &payer, &oid, &items, mode).unwrap()
    });
    let client = CheckoutClient::new(&e, &id);
    let check = |entries: &Vec<StandingItemV4>, proof: &Option<Bytes>| {
        client.try_checkout_v4(
            &payer,
            &oid,
            &asset,
            &mode,
            entries,
            &Vec::new(&e),
            &Some(transfer.clone()),
            proof,
        )
    };
    let section = zk.map(|b| Bytes::from_slice(&e, b));
    let submit = |entries: &Vec<StandingItemV4>| check(entries, &section);
    if let Some(proof) = section.as_ref() {
        assert_eq!(check(&items, &None), Err(Ok(Error::ZkInputMismatch)));
        assert_eq!(submit(&items), Err(Ok(Error::ZkVkNotFound)));
        e.as_contract(&id, || e.storage().instance().set(&Key::FleetAdmin, &payer));
        client.register_zk_vk(&Bytes::from_slice(
            &e,
            include_bytes!("../../../circuits/private-terms/vk.bin"),
        ));
        for i in [36, 68, 100, 132, 164, 228, 292, 356, 388, 420] {
            let mut bad = proof.clone();
            bad.set(i, bad.get(i).unwrap() ^ 1);
            assert_eq!(check(&items, &Some(bad)), Err(Ok(Error::ZkInputMismatch)));
        }
        let mut bad = proof.clone();
        bad.set(196, 0xff);
        assert_eq!(check(&items, &Some(bad)), Err(Ok(Error::ZkInputMismatch)));
        assert_eq!(client.settled(&payer, &oid), None);
    }
    assert_eq!(submit(&Vec::new(&e)), Err(Ok(Error::InvalidItems)));
    e.ledger().set_timestamp(x.valid_from - 1);
    assert_eq!(submit(&items), Err(Ok(Error::NotYetValid)));
    e.ledger().set_timestamp(x.valid_until);
    assert_eq!(submit(&items), Err(Ok(Error::Expired)));
    e.ledger().set_timestamp(x.valid_from);
    let mut different = x.clone();
    different.terms = BytesN::from_array(&e, &[0; 32]);
    assert_eq!(
        submit(&soroban_sdk::vec![&e, different]),
        Err(Ok(Error::ConfidentialProofInvalid))
    );
    assert_eq!(submit(&items), Ok(Ok(digest.clone())));
    assert_eq!(submit(&items), Err(Ok(Error::AlreadySettled)));
    e.as_contract(&id, || {
        let key = Key::Order(payer.clone(), oid.clone());
        let mut marker: Marker = e.storage().persistent().get(&key).unwrap();
        marker.digest = BytesN::from_array(&e, &[0; 32]);
        e.storage().persistent().set(&key, &marker);
    });
    assert_eq!(submit(&items), Err(Ok(Error::OrderConflict)));
    let result =
        ScVal::from_xdr_base64(claim["return_value"].as_str().unwrap(), Limits::none()).unwrap();
    let ScVal::Bytes(bytes) = result else {
        panic!()
    };
    assert_eq!(&bytes[..], &digest.to_array());
    let events = claim["events"].as_array().unwrap();
    assert_eq!(events.len(), 2);
    for (i, event) in events.iter().enumerate() {
        let event =
            ContractEvent::from_xdr_base64(event.as_str().unwrap(), Limits::none()).unwrap();
        let ContractEventBody::V0(body) = event.body;
        let ScVal::Map(Some(fields)) = body.data else {
            panic!()
        };
        assert_eq!(fields.len(), if i == 0 { 9 } else { 4 });
        for entry in fields.iter() {
            match &entry.val {
                ScVal::Bytes(bytes) => assert!(bytes.len() >= 32),
                ScVal::U32(n) if i == 1 && *n == mode => (),
                ScVal::Address(_) if i == 1 => (),
                ScVal::Vec(Some(ids)) if i == 1 => assert_eq!(&ids[..], &[ScVal::Void]),
                _ => panic!("unexpected public payout field"),
            }
        }
    }
}
