use crate::transfers::*;
use stellar_xdr::*;
use stemproof_package::grant::{Item, Purchase};
fn item(x: &Item, v4: bool) -> ScVal {
    let mut pairs = vec![
        ("slot", ScVal::U32(x.slot.into())),
        ("musician", bytes(&x.musician.0)),
        ("source", bytes(&x.source.0)),
        ("terms", bytes(&x.terms.0)),
        ("payee", destination(x, false)),
        ("price", ScVal::U64(x.price.0)),
        ("valid_until", ScVal::U64(x.valid_until.0)),
        ("grant_signature", bytes(&x.grant_signature.0)),
        ("min_price", ScVal::U64(x.min_price.0)),
        ("agreement_digest", bytes(&x.agreement_digest.0)),
        ("valid_from", ScVal::U64(x.valid_from.0)),
        ("use_code", ScVal::U32(x.use_code.into())),
        ("allowed_flags", ScVal::U32(x.allowed_flags.into())),
        ("granted_flags", ScVal::U32(x.granted_flags.into())),
    ];
    if v4 {
        pairs.extend([
            ("payee_mux_id", mux_id(x)),
            (
                "pq_key_id",
                x.pq_key_id.map_or(ScVal::Void, |k| bytes(&k.0)),
            ),
            (
                "inline_pq_index",
                x.inline_pq_index.map_or(ScVal::Void, ScVal::U32),
            ),
            (
                "pq_sig",
                x.pq_sig.as_ref().map_or(ScVal::Void, |s| bytes(&s.0)),
            ),
            (
                "wallet_pq_binding_sig",
                x.wallet_pq_binding_sig.map_or(ScVal::Void, |s| bytes(&s.0)),
            ),
        ]);
    }
    ScMap::sorted_from_pairs(
        pairs
            .into_iter()
            .map(|(k, v)| (ScVal::Symbol(symbol(k)), v)),
    )
    .unwrap()
    .into()
}
fn call(id: [u8; 32], method: &str, args: Vec<ScVal>) -> InvokeContractArgs {
    InvokeContractArgs {
        contract_address: ScAddress::Contract(contract(id)),
        function_name: symbol(method),
        args: args.try_into().unwrap(),
    }
}
fn auth(
    call: InvokeContractArgs,
    children: Vec<SorobanAuthorizedInvocation>,
) -> SorobanAuthorizedInvocation {
    SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(call),
        sub_invocations: children.try_into().unwrap(),
    }
}
pub fn invocation<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
) -> InvokeHostFunctionOp {
    invocation_for(p, false)
}
pub fn invocation_for<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    payer_is_contract: bool,
) -> InvokeHostFunctionOp {
    build_invocation(p, payer_is_contract, None, None)
}
fn build_invocation<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    payer_is_contract: bool,
    conf: Option<&[u8]>,
    zk: Option<&[u8]>,
) -> InvokeHostFunctionOp {
    let payer = if payer_is_contract {
        ScVal::Address(ScAddress::Contract(contract(p.payer.0)))
    } else {
        account(p.payer.0)
    };
    let v4 = p.asset.is_some();
    let items: Vec<_> = p.items.as_ref().iter().map(|x| item(x, v4)).collect();
    let mut args = vec![payer.clone(), bytes(&p.order_id.0)];
    if let Some(asset) = p.asset {
        args.extend([
            ScVal::Address(ScAddress::Contract(contract(asset.0))),
            ScVal::U32(if zk.is_some() {
                2
            } else {
                u32::from(conf.is_some())
            }),
        ]);
    }
    args.push(ScVal::Vec(Some(ScVec(items.try_into().unwrap()))));
    if v4 {
        let keys: Vec<_> = p.inline_pq_keys.iter().map(|k| bytes(&k.0)).collect();
        args.extend([
            ScVal::Vec(Some(ScVec(keys.try_into().unwrap()))),
            conf.map_or(ScVal::Void, bytes),
            zk.map_or(ScVal::Void, bytes),
        ]);
    }
    let root = call(
        p.checkout.0,
        if v4 { "checkout_v4" } else { "checkout" },
        args,
    );
    let children = p
        .items
        .as_ref()
        .iter()
        .filter(|x| x.payee != p.payer)
        .map(|x| {
            auth(
                call(
                    p.asset.unwrap_or(p.native_sac).0,
                    if conf.is_some() {
                        "confidential_transfer"
                    } else {
                        "transfer"
                    },
                    vec![
                        payer.clone(),
                        destination(x, true),
                        conf.map_or_else(|| i128::from(x.price.0).into(), bytes),
                    ],
                ),
                vec![],
            )
        })
        .collect();
    InvokeHostFunctionOp {
        host_function: HostFunction::InvokeContract(root.clone()),
        auth: vec![SorobanAuthorizationEntry {
            credentials: SorobanCredentials::SourceAccount,
            root_invocation: auth(root, children),
        }]
        .try_into()
        .unwrap(),
    }
}
pub fn unwrap_inner(
    tx: &TransactionEnvelope,
) -> Option<(&TransactionV1Envelope, Option<&FeeBumpTransactionEnvelope>)> {
    match tx {
        TransactionEnvelope::Tx(env) => Some((env, None)),
        TransactionEnvelope::TxFeeBump(outer) => {
            if outer.signatures.is_empty() || outer.tx.fee <= 0 {
                return None;
            }
            match &outer.tx.inner_tx {
                FeeBumpTransactionInnerTx::Tx(inner) => Some((inner, Some(outer))),
            }
        }
        _ => None,
    }
}

pub fn fee_payer(tx: &TransactionEnvelope) -> Option<&MuxedAccount> {
    let (inner, outer) = unwrap_inner(tx)?;
    Some(outer.map_or(&inner.tx.source_account, |o| &o.tx.fee_source))
}

/// Extract a CAP-0071 contract smart-account authorization entry from a transaction envelope, if present.
pub fn smart_account_auth(tx: &TransactionEnvelope) -> Option<&SorobanAuthorizationEntry> {
    let (inner, _outer) = unwrap_inner(tx)?;
    let [op] = inner.tx.operations.as_slice() else {
        return None;
    };
    let OperationBody::InvokeHostFunction(invoke) = &op.body else {
        return None;
    };
    invoke.auth.iter().find(|entry| {
        matches!(
            &entry.credentials,
            SorobanCredentials::Address(creds) | SorobanCredentials::AddressV2(creds)
                if matches!(creds.address, ScAddress::Contract(_))
        )
    })
}

pub fn matches<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    tx: &TransactionEnvelope,
    close: u64,
) -> bool {
    matches_payload(p, tx, close, None, None)
}
pub(crate) fn matches_payload<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    tx: &TransactionEnvelope,
    close: u64,
    conf: Option<&[u8]>,
    zk: Option<&[u8]>,
) -> bool {
    let Some((env, _outer)) = unwrap_inner(tx) else {
        return false;
    };
    let t = &env.tx;
    let Preconditions::Time(bounds) = &t.cond else {
        return false;
    };
    let [op] = t.operations.as_slice() else {
        return false;
    };
    if conf.is_some() && smart_account_auth(tx).is_some() {
        return false;
    }
    // Stellar Core permits equality at both time bounds (min_time <= close <= max_time).
    // Grant validity expiry (close < valid_until) is enforced independently in settlement.rs.
    let base_ok = !env.signatures.is_empty()
        && t.memo == Memo::None
        && t.seq_num.0 > 0
        && matches!(t.ext, TransactionExt::V1(_))
        && bounds.min_time.0 <= close
        && (bounds.max_time.0 == 0 || close <= bounds.max_time.0)
        && p.items
            .as_ref()
            .iter()
            .all(|x| x.valid_from.0 <= close && bounds.max_time.0 <= x.valid_until.0)
        && op.source_account.is_none();
    if !base_ok {
        return false;
    }
    // PLONK and Groth16 are randomized. A fresh export must prove the exact statement
    // certified at checkout, including the key, grant and payment point.
    let zk = if let Some(export) = zk {
        let OperationBody::InvokeHostFunction(invoke) = &op.body else {
            return false;
        };
        let HostFunction::InvokeContract(call) = &invoke.host_function else {
            return false;
        };
        let Some(ScVal::Bytes(actual)) = call.args.get(7) else {
            return false;
        };
        let raw: &[u8] = actual.as_ref();
        if raw.len() != export.len()
            || stemproof_package::zk_table::wire_size(raw) != Some(raw.len())
            || raw.get(..452) != export.get(..452)
        {
            return false;
        }
        Some(raw)
    } else {
        None
    };
    // Classic Ed25519 G-account payer.
    if t.source_account == MuxedAccount::Ed25519(Uint256(p.payer.0))
        && op.body == OperationBody::InvokeHostFunction(build_invocation(p, false, conf, zk))
    {
        return true;
    }
    // CAP-0071 contract smart-account payer submitted by any Ed25519 sponsor G-account.
    if matches!(t.source_account, MuxedAccount::Ed25519(_))
        && let OperationBody::InvokeHostFunction(actual_op) = &op.body
        && actual_op.auth.len() == 1
    {
        let entry = &actual_op.auth[0];
        let creds_addr = match &entry.credentials {
            SorobanCredentials::Address(c) | SorobanCredentials::AddressV2(c) => Some(&c.address),
            _ => None,
        };
        if creds_addr == Some(&ScAddress::Contract(contract(p.payer.0))) {
            let expected = invocation_for(p, true);
            return actual_op.host_function == expected.host_function
                && entry.root_invocation == expected.auth[0].root_invocation;
        }
    }
    false
}
