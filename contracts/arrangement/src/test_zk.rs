use super::*;
use ed25519_dalek::SigningKey;
use soroban_sdk::{Bytes, IntoVal, testutils::Events};

fn negate_alpha(vk: &Bytes) -> Bytes {
    const P: [u8; 32] = [
        0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58,
        0x5d, 0x97, 0x81, 0x6a, 0x91, 0x68, 0x71, 0xca, 0x8d, 0x3c, 0x20, 0x8c, 0x16, 0xd8, 0x7c,
        0xfd, 0x47,
    ];
    let mut y = [0u8; 32];
    vk.slice(32..64).copy_into_slice(&mut y);
    let mut neg = [0u8; 32];
    let mut borrow = 0i16;
    for i in (0..32).rev() {
        let diff = P[i] as i16 - y[i] as i16 - borrow;
        if diff < 0 {
            neg[i] = (diff + 256) as u8;
            borrow = 1;
        } else {
            neg[i] = diff as u8;
            borrow = 0;
        }
    }
    let mut out = vk.clone();
    out.copy_from_slice(32, &neg);
    out
}

#[test]
fn registry_auth_and_pairing() {
    let f = test::fixture(0);
    let e = &f.e;
    let client = f.client();
    let vk = Bytes::from_slice(e, include_bytes!("../../../circuits/private-terms/vk.bin"));
    assert_eq!(client.try_register_zk_vk(&vk), Err(Ok(Error::Unauthorized)));

    let first_sk = SigningKey::from_bytes(&[76; 32]);
    let second_sk = SigningKey::from_bytes(&[77; 32]);
    let first = test_migrate::account(e, &first_sk);
    let second = test_migrate::account(e, &second_sk);
    e.as_contract(&f.id, || {
        e.storage().instance().set(
            &Key::FleetAdmin,
            &FleetAdmin::Governance(first.clone(), second),
        )
    });
    // Missing auth and 1-of-2 partial auth must fail.
    assert!(client.try_register_zk_vk(&vk).is_err());
    let partial = test_migrate::approval_fn(
        &first_sk,
        1,
        &f.id,
        "register_zk_vk",
        (vk.clone(),).into_val(e),
    );
    e.set_auths(&[partial]);
    assert!(client.try_register_zk_vk(&vk).is_err());

    e.mock_all_auths();
    assert_eq!(
        client.try_register_zk_vk(&Bytes::new(e)),
        Err(Ok(Error::ZkVkNotFound))
    );
    // Reject infinity alpha, non-canonical Fp, off-curve alpha, off-curve IC[0],
    // infinity beta/gamma/delta, and off-curve G2 beta.
    let mut zero_alpha = vk.clone();
    zero_alpha.copy_from_slice(0, &[0u8; 64]);
    assert_eq!(
        client.try_register_zk_vk(&zero_alpha),
        Err(Ok(Error::ZkVkNotFound))
    );
    let mut bad_fp = vk.clone();
    bad_fp.copy_from_slice(
        0,
        &[
            0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81,
            0x58, 0x5d, 0x97, 0x81, 0x6a, 0x91, 0x68, 0x71, 0xca, 0x8d, 0x3c, 0x20, 0x8c, 0x16,
            0xd8, 0x7c, 0xfd, 0x47,
        ],
    );
    assert_eq!(
        client.try_register_zk_vk(&bad_fp),
        Err(Ok(Error::ZkVkNotFound))
    );
    let mut bad_vk = vk.clone();
    bad_vk.set(0, bad_vk.get(0).unwrap() ^ 1);
    assert_eq!(
        client.try_register_zk_vk(&bad_vk),
        Err(Ok(Error::ZkVkNotFound))
    );
    let mut bad_ic = vk.clone();
    bad_ic.set(448, bad_ic.get(448).unwrap() ^ 1);
    assert_eq!(
        client.try_register_zk_vk(&bad_ic),
        Err(Ok(Error::ZkVkNotFound))
    );
    for offset in [64u32, 192, 320] {
        let mut zero_g2 = vk.clone();
        zero_g2.copy_from_slice(offset, &[0u8; 128]);
        assert_eq!(
            client.try_register_zk_vk(&zero_g2),
            Err(Ok(Error::ZkVkNotFound))
        );
    }
    let mut bad_g2 = vk.clone();
    bad_g2.set(191, bad_g2.get(191).unwrap() ^ 1);
    assert!(client.try_register_zk_vk(&bad_g2).is_err());

    let id = client.register_zk_vk(&vk);
    assert_eq!(e.events().all().events().len(), 1);
    // Idempotent repeat does not re-emit or mutate.
    assert_eq!(client.register_zk_vk(&vk), id);
    assert!(e.events().all().events().is_empty());

    // Any valid distinct Groth16 BN254 VK can be registered alongside vk.bin (no hardcode).
    let vk2 = negate_alpha(&vk);
    let id2 = client.register_zk_vk(&vk2);
    assert_ne!(id, id2);
    assert_eq!(e.events().all().events().len(), 1);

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
        // A proof for vk1 fails when pointed at vk2.
        let mut wrong_vk = proof.clone();
        wrong_vk.copy_from_slice(4, &id2.to_array());
        assert_eq!(zk::pairing(e, &wrong_vk), Err(Error::ZkProofInvalid));
        for index in [196, 228, 260, 324, 388] {
            let mut bad = proof.clone();
            bad.set(index, bad.get(index).unwrap() ^ 1);
            assert_eq!(zk::pairing(e, &bad), Err(Error::ZkProofInvalid));
        }
        let mut bad = proof.clone();
        bad.set(4, 0);
        assert_eq!(zk::pairing(e, &bad), Err(Error::ZkVkNotFound));
        // Existing VK key cannot be overwritten with different bytes.
        e.storage()
            .persistent()
            .set(&Key::ZkVk(id.clone()), &Bytes::new(e));
    });
    assert_eq!(client.try_register_zk_vk(&vk), Err(Ok(Error::ZkVkNotFound)));
}

#[test]
fn certified_compliance_uses_real_token_and_rejects_replays() {
    let (proof, receipt) =
        include_bytes!("../../../fixtures/compliance/checkout.stpf").split_at(708);
    test_confidential::replay(receipt, Some(proof))
}
