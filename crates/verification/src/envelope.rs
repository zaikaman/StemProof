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
    let payer = account(p.payer.0);
    let v4 = p.asset.is_some();
    let items: Vec<_> = p.items.as_ref().iter().map(|x| item(x, v4)).collect();
    let mut args = vec![payer.clone(), bytes(&p.order_id.0)];
    if let Some(asset) = p.asset {
        args.extend([
            ScVal::Address(ScAddress::Contract(contract(asset.0))),
            ScVal::U32(0),
        ]);
    }
    args.push(ScVal::Vec(Some(ScVec(items.try_into().unwrap()))));
    if v4 {
        let keys: Vec<_> = p.inline_pq_keys.iter().map(|k| bytes(&k.0)).collect();
        args.extend([
            ScVal::Vec(Some(ScVec(keys.try_into().unwrap()))),
            ScVal::Void,
            ScVal::Void,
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
                    "transfer",
                    vec![
                        payer.clone(),
                        destination(x, true),
                        i128::from(x.price.0).into(),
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

pub fn matches<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    tx: &TransactionEnvelope,
    close: u64,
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
    // Stellar Core permits equality at both time bounds (min_time <= close <= max_time).
    // Grant validity expiry (close < valid_until) is enforced independently in settlement.rs.
    !env.signatures.is_empty()
        && t.source_account == MuxedAccount::Ed25519(Uint256(p.payer.0))
        && t.memo == Memo::None
        && t.seq_num.0 > 0
        && matches!(t.ext, TransactionExt::V1(_))
        && bounds.min_time.0 <= close
        && (bounds.max_time.0 == 0 || close <= bounds.max_time.0)
        && p.items
            .as_ref()
            .iter()
            .all(|x| x.valid_from.0 <= close && bounds.max_time.0 <= x.valid_until.0)
        && op.source_account.is_none()
        && op.body == OperationBody::InvokeHostFunction(invocation(p))
}
