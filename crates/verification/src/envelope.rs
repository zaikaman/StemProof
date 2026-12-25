use crate::transfers::*;
use stellar_xdr::*;
use stemproof_package::grant::{Item, Purchase};
fn item(x: &Item) -> ScVal {
    let pairs = [
        ("slot", ScVal::U32(x.slot.into())),
        ("musician", bytes(&x.musician.0)),
        ("source", bytes(&x.source.0)),
        ("terms", bytes(&x.terms.0)),
        ("payee", account(x.payee.0)),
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
    let items: Vec<_> = p.items.as_ref().iter().map(item).collect();
    let root = call(
        p.checkout.0,
        "checkout",
        vec![
            payer.clone(),
            bytes(&p.order_id.0),
            ScVal::Vec(Some(ScVec(items.try_into().unwrap()))),
        ],
    );
    let children = p
        .items
        .as_ref()
        .iter()
        .filter(|x| x.payee != p.payer)
        .map(|x| {
            auth(
                call(
                    p.native_sac.0,
                    "transfer",
                    vec![
                        payer.clone(),
                        account(x.payee.0),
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
pub fn unwrap_inner<'a>(
    tx: &'a TransactionEnvelope,
) -> Option<(&'a TransactionV1Envelope, Option<&'a FeeBumpTransactionEnvelope>)> {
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
