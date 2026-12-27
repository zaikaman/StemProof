extern crate std;

use crate::{
    CampaignSmartAccount, CampaignSmartAccountClient,
    types::{
        AccountSignatures, BudgetPolicy, DelegateGrant, DelegateSignature, PRIVATE_OFFER_FLAG,
        ROLE_EDITOR, ROLE_SUPERVISOR_AGENT, SmartAccountError, WebAuthnSignature,
    },
};
use base64::Engine;
use ed25519_dalek::SigningKey as EdSigningKey;
use p256::ecdsa::{Signature as P256Sig, SigningKey as P256SigningKey, signature::Signer};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    Address, Bytes, BytesN, Env, IntoVal, Map, Symbol, TryFromVal, Val, Vec,
    auth::{Context, ContractContext},
    contract, contractimpl,
    testutils::{Address as _, Ledger as _},
    vec,
};

#[contract]
struct FailingCheckout;

#[contractimpl]
impl FailingCheckout {
    pub fn spend_and_fail(env: Env, account: Address, asset: Address, amount: i128) {
        account.require_auth();
        let _ = (env, asset, amount);
        panic!("downstream failure must roll back spent");
    }
}

fn p256_keypair(seed: u8) -> (P256SigningKey, [u8; 65]) {
    let mut sk_bytes = [seed; 32];
    sk_bytes[0] = seed.max(1);
    let sk = P256SigningKey::from_bytes((&sk_bytes).into()).unwrap();
    let vk = sk.verifying_key();
    let point = vk.to_sec1_point(false);
    let mut pk = [0u8; 65];
    pk.copy_from_slice(point.as_bytes());
    (sk, pk)
}

fn sign_webauthn(
    env: &Env,
    sk: &P256SigningKey,
    payload: &[u8; 32],
    nonce: [u8; 32],
) -> AccountSignatures {
    sign_for_site(
        env,
        sk,
        payload,
        nonce,
        b"studio.stemproof.test",
        "https://studio.stemproof.test",
    )
}

fn sign_for_site(
    env: &Env,
    sk: &P256SigningKey,
    payload: &[u8; 32],
    nonce: [u8; 32],
    rp_id: &[u8],
    origin: &str,
) -> AccountSignatures {
    let mut auth_data = [0u8; 37];
    auth_data[..32].copy_from_slice(&Sha256::digest(rp_id));
    auth_data[32] = 0x01; // UP flag
    let challenge_b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(payload);
    let client_data = std::format!(
        "{{\"type\":\"webauthn.get\",\"challenge\":\"{challenge_b64}\",\"origin\":\"{origin}\"}}"
    );
    let client_hash = Sha256::digest(client_data.as_bytes());
    let mut msg = std::vec::Vec::with_capacity(37 + 32);
    msg.extend_from_slice(&auth_data);
    msg.extend_from_slice(&client_hash);
    let sig: P256Sig = sk.sign(&msg);
    let normalized = sig.normalize_s();
    let sig_bytes: [u8; 64] = normalized.to_bytes().into();
    AccountSignatures::Passkey(WebAuthnSignature {
        authenticator_data: Bytes::from_slice(env, &auth_data),
        client_data_json: Bytes::from_slice(env, client_data.as_bytes()),
        signature: BytesN::from_array(env, &sig_bytes),
        challenge_nonce: BytesN::from_array(env, &nonce),
    })
}

fn sign_delegate(
    env: &Env,
    sk: &EdSigningKey,
    payload: &[u8; 32],
    nonce: u64,
) -> AccountSignatures {
    let pk = BytesN::from_array(env, &sk.verifying_key().to_bytes());
    let sig = BytesN::from_array(env, &ed25519_dalek::Signer::sign(sk, payload).to_bytes());
    AccountSignatures::Delegate(DelegateSignature {
        delegate_pubkey: pk,
        signature: sig,
        nonce,
    })
}

fn setup(
    env: &Env,
) -> (
    Address,
    CampaignSmartAccountClient<'_>,
    P256SigningKey,
    Address,
    Address,
) {
    env.ledger().with_mut(|l| l.timestamp = 1_700_000_000);
    let (root_sk, root_pk) = p256_keypair(7);
    let asset = Address::generate(env);
    let checkout = Address::generate(env);
    let credential_id = Bytes::from_slice(env, b"cred-stemproof-1");
    let campaign_id = BytesN::from_array(env, &[0x11; 32]);
    let expires_at: u64 = 1_700_086_400; // +24h
    let allowed = vec![env, checkout.clone()];
    let budgets = vec![
        env,
        (
            asset.clone(),
            BudgetPolicy {
                cap: 15_000_000,
                spent: 0,
                max_per_order: 12_000_000,
            },
        ),
    ];
    let id = env.register(
        CampaignSmartAccount,
        (
            BytesN::from_array(env, &root_pk),
            credential_id,
            campaign_id,
            expires_at,
            allowed,
            budgets,
            (
                BytesN::from_array(env, &Sha256::digest(b"studio.stemproof.test").into()),
                BytesN::from_array(
                    env,
                    &Sha256::digest(b"https://studio.stemproof.test").into(),
                ),
            ),
        ),
    );
    let client = CampaignSmartAccountClient::new(env, &id);
    (id, client, root_sk, asset, checkout)
}

fn transfer_ctx(env: &Env, asset: &Address, from: &Address, to: &Address, amount: i128) -> Context {
    Context::Contract(ContractContext {
        contract: asset.clone(),
        fn_name: Symbol::new(env, "transfer"),
        args: (from.clone(), to.clone(), amount).into_val(env),
    })
}

fn checkout_ctx(
    env: &Env,
    checkout: &Address,
    payer: &Address,
    payee: &Address,
    price: u64,
    allowed_flags: u32,
    granted_flags: u32,
) -> Context {
    let mut item: Map<Symbol, Val> = Map::new(env);
    item.set(Symbol::new(env, "payee"), payee.into_val(env));
    item.set(Symbol::new(env, "price"), price.into_val(env));
    item.set(
        Symbol::new(env, "allowed_flags"),
        allowed_flags.into_val(env),
    );
    item.set(
        Symbol::new(env, "granted_flags"),
        granted_flags.into_val(env),
    );
    let items: Vec<Map<Symbol, Val>> = vec![env, item];
    let order_id = BytesN::from_array(env, &[0x22; 32]);
    Context::Contract(ContractContext {
        contract: checkout.clone(),
        fn_name: Symbol::new(env, "checkout"),
        args: (payer.clone(), order_id, items).into_val(env),
    })
}

#[test]
fn passkey_root_auth_and_replay_guard() {
    let env = Env::default();
    let (id, client, root_sk, asset, checkout) = setup(&env);
    let payload = [0xAA; 32];
    let sig = sign_webauthn(&env, &root_sk, &payload, [0x01; 32]);
    for (rp, site) in [
        ("wrong.test", "https://studio.stemproof.test"),
        (
            "studio.stemproof.test",
            "https://studio.stemproof.test:8443",
        ),
    ] {
        let invalid = sign_for_site(&env, &root_sk, &payload, [1; 32], rp.as_bytes(), site);
        assert_eq!(
            env.try_invoke_contract_check_auth::<SmartAccountError>(
                &id,
                &BytesN::from_array(&env, &payload),
                invalid.into_val(&env),
                &vec![&env, transfer_ctx(&env, &asset, &id, &checkout, 1)]
            ),
            Err(Ok(SmartAccountError::InvalidAuth))
        );
        assert_eq!(client.get_budget(&asset).unwrap().spent, 0);
    }
    let to = Address::generate(&env);
    let ctxs = vec![
        &env,
        checkout_ctx(&env, &checkout, &id, &to, 5_000_000, 127, 63),
        transfer_ctx(&env, &asset, &id, &to, 5_000_000),
    ];

    env.try_invoke_contract_check_auth::<SmartAccountError>(
        &id,
        &BytesN::from_array(&env, &payload),
        sig.clone().into_val(&env),
        &ctxs,
    )
    .unwrap();
    assert_eq!(client.get_budget(&asset).unwrap().spent, 5_000_000);

    // Replaying the same challenge nonce must be refused.
    let replay = env.try_invoke_contract_check_auth::<SmartAccountError>(
        &id,
        &BytesN::from_array(&env, &payload),
        sig.into_val(&env),
        &ctxs,
    );
    assert_eq!(replay, Err(Ok(SmartAccountError::ChallengeReplayed)));
}

#[test]
fn delegated_spend_cap_expiry_revocation_and_private_lock() {
    let env = Env::default();
    env.mock_all_auths();
    let (id, client, _root_sk, asset, checkout) = setup(&env);
    let del_sk = EdSigningKey::from_bytes(&[9u8; 32]);
    let del_pk = BytesN::from_array(&env, &del_sk.verifying_key().to_bytes());
    let to = Address::generate(&env);

    client.add_delegate(
        &del_pk,
        &DelegateGrant {
            active: true,
            role: ROLE_SUPERVISOR_AGENT,
            max_per_order: 10_000_000,
            spent: 0,
            cap: 15_000_000,
            expires_at: 1_700_040_000,
            required_rights_mask: 1,
            nonce: 0,
            require_human_for_private: true,
        },
    );

    // 1. Valid 10-unit delegated spend passes.
    let p1 = [0x10; 32];
    let s1 = sign_delegate(&env, &del_sk, &p1, 0);
    let c1 = vec![
        &env,
        checkout_ctx(&env, &checkout, &id, &to, 10_000_000, 127, 3),
        transfer_ctx(&env, &asset, &id, &to, 10_000_000),
    ];
    env.try_invoke_contract_check_auth::<SmartAccountError>(
        &id,
        &BytesN::from_array(&env, &p1),
        s1.into_val(&env),
        &c1,
    )
    .unwrap();
    assert_eq!(client.get_budget(&asset).unwrap().spent, 10_000_000);
    assert_eq!(client.get_delegate(&del_pk).unwrap().spent, 10_000_000);

    // 2. Follow-up 8-unit spend breaches cumulative 15-unit cap and leaves spent unchanged.
    let p2 = [0x20; 32];
    let s2 = sign_delegate(&env, &del_sk, &p2, 1);
    let c2 = vec![
        &env,
        checkout_ctx(&env, &checkout, &id, &to, 8_000_000, 127, 3),
        transfer_ctx(&env, &asset, &id, &to, 8_000_000),
    ];
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &p2),
            s2.into_val(&env),
            &c2,
        ),
        Err(Ok(SmartAccountError::BudgetExceeded))
    );
    assert_eq!(client.get_budget(&asset).unwrap().spent, 10_000_000);

    // 3. Private offer flag blocked for delegate when require_human_for_private is true.
    let p3 = [0x30; 32];
    let s3 = sign_delegate(&env, &del_sk, &p3, 1);
    let c3 = vec![
        &env,
        checkout_ctx(
            &env,
            &checkout,
            &id,
            &to,
            2_000_000,
            PRIVATE_OFFER_FLAG | 1,
            1,
        ),
        transfer_ctx(&env, &asset, &id, &to, 2_000_000),
    ];
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &p3),
            s3.into_val(&env),
            &c3,
        ),
        Err(Ok(SmartAccountError::HumanApprovalRequired))
    );

    // 4. Missing required rights mask rejected.
    let p4 = [0x40; 32];
    let s4 = sign_delegate(&env, &del_sk, &p4, 1);
    let c4 = vec![
        &env,
        checkout_ctx(&env, &checkout, &id, &to, 2_000_000, 127, 0),
        transfer_ctx(&env, &asset, &id, &to, 2_000_000),
    ];
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &p4),
            s4.into_val(&env),
            &c4,
        ),
        Err(Ok(SmartAccountError::RightsMaskMismatch))
    );

    // 5. Unlisted contract rejected.
    let unlisted = Address::generate(&env);
    let p5 = [0x50; 32];
    let s5 = sign_delegate(&env, &del_sk, &p5, 1);
    let c5 = vec![
        &env,
        checkout_ctx(&env, &unlisted, &id, &to, 1_000_000, 127, 1),
    ];
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &p5),
            s5.into_val(&env),
            &c5,
        ),
        Err(Ok(SmartAccountError::ContractNotAllowed))
    );

    // 6. Delegate cannot self-authorize add_delegate/revoke_delegate.
    let p6 = [0x60; 32];
    let s6 = sign_delegate(&env, &del_sk, &p6, 1);
    let c6 = vec![
        &env,
        Context::Contract(ContractContext {
            contract: id.clone(),
            fn_name: Symbol::new(&env, "revoke_delegate"),
            args: (del_pk.clone(),).into_val(&env),
        }),
    ];
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &p6),
            s6.into_val(&env),
            &c6,
        ),
        Err(Ok(SmartAccountError::InvalidAuth))
    );

    // 7. Revoked delegate fails immediately.
    client.revoke_delegate(&del_pk);
    let p7 = [0x70; 32];
    let s7 = sign_delegate(&env, &del_sk, &p7, 1);
    let c7 = vec![&env, transfer_ctx(&env, &asset, &id, &to, 1_000_000)];
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &p7),
            s7.into_val(&env),
            &c7,
        ),
        Err(Ok(SmartAccountError::DelegateRevoked))
    );
}

#[test]
fn expiry_and_cross_account_replay_rejected() {
    let env = Env::default();
    env.mock_all_auths();
    let (id, client, _root_sk, asset, checkout) = setup(&env);
    let (id2, client2, _root_sk2, asset2, checkout2) = setup(&env);
    let del_sk = EdSigningKey::from_bytes(&[4u8; 32]);
    let del_pk = BytesN::from_array(&env, &del_sk.verifying_key().to_bytes());
    let grant = DelegateGrant {
        active: true,
        role: ROLE_EDITOR,
        max_per_order: 5_000_000,
        spent: 0,
        cap: 10_000_000,
        expires_at: 1_700_010_000,
        required_rights_mask: 0,
        nonce: 0,
        require_human_for_private: false,
    };
    client.add_delegate(&del_pk, &grant);
    client2.add_delegate(&del_pk, &grant);

    let to = Address::generate(&env);
    let payload = [0x55; 32];
    let sig = sign_delegate(&env, &del_sk, &payload, 0);
    // Use nonce 0 on account 1.
    env.try_invoke_contract_check_auth::<SmartAccountError>(
        &id,
        &BytesN::from_array(&env, &payload),
        sig.clone().into_val(&env),
        &vec![
            &env,
            checkout_ctx(&env, &checkout, &id, &to, 1_000_000, 127, 1),
            transfer_ctx(&env, &asset, &id, &to, 1_000_000),
        ],
    )
    .unwrap();
    // Same nonce 0 replayed on account 1 fails.
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &payload),
            sig.clone().into_val(&env),
            &vec![
                &env,
                checkout_ctx(&env, &checkout, &id, &to, 1_000_000, 127, 1),
                transfer_ctx(&env, &asset, &id, &to, 1_000_000)
            ],
        ),
        Err(Ok(SmartAccountError::ChallengeReplayed))
    );
    // Account 2 maintains independent replay state and spent counter (no cross-account contamination).
    assert_eq!(client2.get_budget(&asset2).unwrap().spent, 0);
    env.try_invoke_contract_check_auth::<SmartAccountError>(
        &id2,
        &BytesN::from_array(&env, &payload),
        sig.clone().into_val(&env),
        &vec![
            &env,
            checkout_ctx(&env, &checkout2, &id2, &to, 1_000_000, 127, 1),
            transfer_ctx(&env, &asset2, &id2, &to, 1_000_000),
        ],
    )
    .unwrap();
    assert_eq!(client2.get_budget(&asset2).unwrap().spent, 1_000_000);
    // Replaying again on account 2 also fails.
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id2,
            &BytesN::from_array(&env, &payload),
            sig.into_val(&env),
            &vec![
                &env,
                checkout_ctx(&env, &checkout2, &id2, &to, 1_000_000, 127, 1),
                transfer_ctx(&env, &asset2, &id2, &to, 1_000_000)
            ],
        ),
        Err(Ok(SmartAccountError::ChallengeReplayed))
    );

    // Advance past delegate expiry.
    env.ledger().with_mut(|l| l.timestamp = 1_700_010_000);
    let p_exp = [0x66; 32];
    let s_exp = sign_delegate(&env, &del_sk, &p_exp, 1);
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &p_exp),
            s_exp.into_val(&env),
            &vec![
                &env,
                checkout_ctx(&env, &checkout, &id, &to, 1_000_000, 127, 1),
                transfer_ctx(&env, &asset, &id, &to, 1_000_000)
            ],
        ),
        Err(Ok(SmartAccountError::DelegateExpired))
    );

    // Advance past account expiry.
    env.ledger().with_mut(|l| l.timestamp = 1_700_086_400);
    let (root_sk, _) = p256_keypair(7);
    let s_root = sign_webauthn(&env, &root_sk, &p_exp, [0x99; 32]);
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &p_exp),
            s_root.into_val(&env),
            &vec![
                &env,
                checkout_ctx(&env, &checkout, &id, &to, 1_000_000, 127, 1),
                transfer_ctx(&env, &asset, &id, &to, 1_000_000)
            ],
        ),
        Err(Ok(SmartAccountError::AccountExpired))
    );
}

#[test]
fn failed_downstream_call_rolls_back_spent_atomically() {
    let env = Env::default();
    env.mock_all_auths();
    let (id, client, _root_sk, asset, checkout) = setup(&env);
    let del_sk = EdSigningKey::from_bytes(&[3u8; 32]);
    let del_pk = BytesN::from_array(&env, &del_sk.verifying_key().to_bytes());
    let fail_id = env.register(FailingCheckout, ());
    let to = Address::generate(&env);

    // Over-order-cap fails without modifying spent.
    client.add_delegate(
        &del_pk,
        &DelegateGrant {
            active: true,
            role: ROLE_EDITOR,
            max_per_order: 4_000_000,
            spent: 0,
            cap: 15_000_000,
            expires_at: 1_700_050_000,
            required_rights_mask: 0,
            nonce: 0,
            require_human_for_private: false,
        },
    );
    let p_cap = [0x77; 32];
    let s_cap = sign_delegate(&env, &del_sk, &p_cap, 0);
    assert_eq!(
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &p_cap),
            s_cap.into_val(&env),
            &vec![
                &env,
                checkout_ctx(&env, &checkout, &id, &to, 5_000_000, 127, 1),
                transfer_ctx(&env, &asset, &id, &to, 5_000_000)
            ],
        ),
        Err(Ok(SmartAccountError::OrderCapExceeded))
    );
    assert_eq!(client.get_budget(&asset).unwrap().spent, 0);
    assert_eq!(client.get_delegate(&del_pk).unwrap().spent, 0);

    // Invoke FailingCheckout contract with auth failure: spent remains 0.
    let res = env.try_invoke_contract::<(), soroban_sdk::Error>(
        &fail_id,
        &Symbol::new(&env, "spend_and_fail"),
        (id.clone(), asset.clone(), 1_000_000i128).into_val(&env),
    );
    assert!(res.is_err());
    assert_eq!(client.get_budget(&asset).unwrap().spent, 0);
    assert_eq!(client.get_delegate(&del_pk).unwrap().spent, 0);
}

#[test]
fn delegate_requires_exact_checkout_payouts_and_visible_spend() {
    let env = Env::default();
    env.mock_all_auths();
    let (id, client, _, asset, checkout) = setup(&env);
    let sk = EdSigningKey::from_bytes(&[18; 32]);
    let pk = BytesN::from_array(&env, &sk.verifying_key().to_bytes());
    client.add_delegate(
        &pk,
        &DelegateGrant {
            active: true,
            role: ROLE_SUPERVISOR_AGENT,
            max_per_order: 15_000_000,
            spent: 0,
            cap: 15_000_000,
            expires_at: 1_700_040_000,
            required_rights_mask: 1,
            nonce: 0,
            require_human_for_private: true,
        },
    );
    let to = Address::generate(&env);
    let other = Address::generate(&env);
    let payment = transfer_ctx(&env, &asset, &id, &to, 7_000_000);
    let root = checkout_ctx(&env, &checkout, &id, &to, 7_000_000, 127, 1);
    let check = |contexts| {
        env.try_invoke_contract_check_auth::<SmartAccountError>(
            &id,
            &BytesN::from_array(&env, &[12; 32]),
            sign_delegate(&env, &sk, &[12; 32], 0).into_val(&env),
            &contexts,
        )
    };
    for bad in [
        vec![&env, payment.clone()],
        vec![&env, payment.clone(), root.clone()],
        vec![&env, root.clone()],
        vec![&env, root.clone(), payment.clone(), payment.clone()],
        vec![
            &env,
            root.clone(),
            transfer_ctx(&env, &asset, &other, &to, 7_000_000),
        ],
        vec![
            &env,
            root.clone(),
            transfer_ctx(&env, &asset, &id, &other, 7_000_000),
        ],
        vec![&env, root.clone(), transfer_ctx(&env, &asset, &id, &to, 1)],
        vec![
            &env,
            checkout_ctx(&env, &checkout, &other, &to, 7_000_000, 127, 1),
            payment.clone(),
        ],
    ] {
        assert_eq!(check(bad), Err(Ok(SmartAccountError::UnsupportedContext)));
    }
    let Context::Contract(c) = root else { panic!() };
    let mut item: Map<Symbol, Val> =
        Vec::<Map<Symbol, Val>>::try_from_val(&env, &c.args.get(2).unwrap())
            .unwrap()
            .first()
            .unwrap();
    item.set(
        Symbol::new(&env, "payee_mux_id"),
        None::<u64>.into_val(&env),
    );
    let v4 = |mode: u32, count: u32| {
        let mut items = Vec::new(&env);
        for _ in 0..count {
            items.push_back(item.clone());
        }
        Context::Contract(ContractContext {
            contract: checkout.clone(),
            fn_name: Symbol::new(&env, "checkout_v4"),
            args: (
                id.clone(),
                BytesN::from_array(&env, &[1; 32]),
                asset.clone(),
                mode,
                items,
                Vec::<Val>::new(&env),
                (),
                (),
            )
                .into_val(&env),
        })
    };
    for mode in [1, 2] {
        assert_eq!(
            check(vec![&env, v4(mode, 1)]),
            Err(Ok(SmartAccountError::InvalidBudget))
        );
    }
    assert_eq!(
        check(vec![&env, v4(0, 2), payment.clone(), payment.clone()]),
        Err(Ok(SmartAccountError::OrderCapExceeded))
    );
    assert_eq!(client.get_budget(&asset).unwrap().spent, 0);
    assert_eq!(client.get_delegate(&pk).unwrap().nonce, 0);
    check(vec![&env, v4(0, 1), payment]).unwrap();
    assert_eq!(client.get_budget(&asset).unwrap().spent, 7_000_000);
    assert_eq!(client.get_delegate(&pk).unwrap().spent, 7_000_000);
}
