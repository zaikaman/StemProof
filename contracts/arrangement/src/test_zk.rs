use super::*;
use soroban_sdk::Bytes;

#[test]
fn registry_auth_and_pairing() {
    let f = test::fixture(0);
    let e = &f.e;
    let client = f.client();
    let vk = Bytes::from_slice(e, include_bytes!("../../../circuits/private-terms/vk.bin"));
    assert_eq!(client.try_register_zk_vk(&vk), Err(Ok(Error::Unauthorized)));
    e.as_contract(&f.id, || {
        e.storage().instance().set(&Key::FleetAdmin, &f.payer)
    });
    assert!(client.try_register_zk_vk(&vk).is_err());
    e.mock_all_auths();
    assert_eq!(
        client.try_register_zk_vk(&Bytes::new(e)),
        Err(Ok(Error::ZkVkNotFound))
    );
    let mut bad_vk = vk.clone();
    bad_vk.set(0, bad_vk.get(0).unwrap() ^ 1);
    assert_eq!(
        client.try_register_zk_vk(&bad_vk),
        Err(Ok(Error::ZkVkNotFound))
    );
    let id = client.register_zk_vk(&vk);
    assert_eq!(client.register_zk_vk(&vk), id);
    let proof = Bytes::from_slice(
        e,
        include_bytes!("../../../circuits/private-terms/tests/sample.zkpf"),
    );
    e.as_contract(&f.id, || {
        assert_eq!(zk::pairing(e, &Bytes::new(e)), Err(Error::ZkInputMismatch));
        let mut bad_magic = proof.clone();
        bad_magic.set(0, b'X');
        assert_eq!(zk::pairing(e, &bad_magic), Err(Error::ZkInputMismatch));
        assert_eq!(zk::pairing(e, &proof), Ok(()));
        for index in [196, 228, 260, 324, 388] {
            let mut bad = proof.clone();
            bad.set(index, bad.get(index).unwrap() ^ 1);
            assert_eq!(zk::pairing(e, &bad), Err(Error::ZkProofInvalid));
        }
        let mut bad = proof.clone();
        bad.set(4, 0);
        assert_eq!(zk::pairing(e, &bad), Err(Error::ZkVkNotFound));
    });
}

#[test]
fn certified_compliance_uses_real_token_and_rejects_replays() {
    let (proof, receipt) =
        include_bytes!("../../../fixtures/compliance/checkout.stpf").split_at(708);
    test_confidential::replay(receipt, Some(proof))
}
