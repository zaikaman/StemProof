use stellar_xdr::*;
use stemproof_package::{digest::order, grant::Purchase};
pub fn bytes(x: &[u8]) -> ScVal {
    ScVal::Bytes(x.to_vec().try_into().expect("fixed width"))
}
pub(crate) fn account(x: [u8; 32]) -> ScVal {
    ScVal::Address(ScAddress::Account(AccountId(
        PublicKey::PublicKeyTypeEd25519(Uint256(x)),
    )))
}
pub(crate) fn contract(x: [u8; 32]) -> ContractId {
    ContractId(Hash(x))
}
pub(crate) fn symbol(s: &str) -> ScSymbol {
    ScSymbol(s.try_into().expect("short ABI symbol"))
}
pub(crate) fn event(id: [u8; 32], topics: Vec<ScVal>, data: ScVal) -> ContractEvent {
    ContractEvent {
        ext: ExtensionPoint::V0,
        contract_id: Some(contract(id)),
        type_: ContractEventType::Contract,
        body: ContractEventBody::V0(ContractEventV0 {
            topics: topics.try_into().unwrap(),
            data,
        }),
    }
}
pub(crate) fn mux_id(x: &stemproof_package::grant::Item) -> ScVal {
    x.payee_mux_id.map_or(ScVal::Void, |n| ScVal::U64(n.0))
}
pub(crate) fn destination(x: &stemproof_package::grant::Item, routed: bool) -> ScVal {
    match x.payee.1 {
        None => account(x.payee.0),
        Some(id) if routed => ScVal::Address(ScAddress::MuxedContract(MuxedContract {
            id,
            contract_id: contract(x.payee.0),
        })),
        Some(_) => ScVal::Address(ScAddress::Contract(contract(x.payee.0))),
    }
}
pub(crate) fn fields<const N: usize>(entries: [(&str, ScVal); N]) -> ScVal {
    ScMap::sorted_from_pairs(
        entries
            .into_iter()
            .map(|(k, v)| (ScVal::Symbol(symbol(k)), v)),
    )
    .unwrap()
    .into()
}
pub fn expected<I: stemproof_package::grant::OrderItems>(p: &Purchase<I>) -> Vec<ContractEvent> {
    expected_for(p, false)
}
pub fn expected_for<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    payer_is_contract: bool,
) -> Vec<ContractEvent> {
    let mut events = Vec::with_capacity(4);
    let asset = p.asset.unwrap_or(p.native_sac);
    let name = if asset == p.native_sac {
        "native"
    } else {
        "USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"
    };
    let from = if payer_is_contract {
        ScVal::Address(ScAddress::Contract(contract(p.payer.0)))
    } else {
        account(p.payer.0)
    };
    for x in p.items.as_ref().iter().filter(|x| x.payee != p.payer) {
        events.push(event(
            asset.0,
            vec![
                symbol("transfer").into(),
                from.clone(),
                destination(x, false),
                ScVal::String(ScString(name.try_into().unwrap())),
            ],
            if x.payee_mux_id.is_some() {
                fields([
                    ("amount", i128::from(x.price.0).into()),
                    ("to_muxed_id", mux_id(x)),
                ])
            } else {
                i128::from(x.price.0).into()
            },
        ))
    }
    if p.asset.is_some() {
        let ids: Vec<_> = p.items.as_ref().iter().map(mux_id).collect();
        events.push(event(
            p.checkout.0,
            vec![symbol("settled_v4").into(), bytes(&p.order_id.0)],
            fields([
                (
                    "asset",
                    ScVal::Address(ScAddress::Contract(contract(asset.0))),
                ),
                ("digest", bytes(&order(p).0)),
                (
                    "payee_mux_ids",
                    ScVal::Vec(Some(ScVec(ids.try_into().unwrap()))),
                ),
                ("settlement_mode", ScVal::U32(0)),
            ]),
        ));
        return events;
    }
    events.push(event(
        p.checkout.0,
        vec![symbol("settled").into(), bytes(&p.order_id.0)],
        bytes(&order(p).0),
    ));
    events
}
pub fn check_route(
    actual_contract: Option<[u8; 32]>,
    expected_contract: Option<[u8; 32]>,
    payee_mux: Option<u64>,
    declared_mux_id: Option<u64>,
    body_matches: bool,
) -> Result<(), &'static str> {
    if actual_contract != expected_contract {
        return Err("ASSET_MISMATCH");
    }
    if payee_mux != declared_mux_id || (payee_mux.is_some() && !body_matches) {
        return Err("MUXED_PAYEE_MISMATCH");
    }
    Ok(())
}
pub fn check<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    events: &[ContractEvent],
) -> Result<(), &'static str> {
    check_for(p, events, false)
}
pub fn check_for<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    events: &[ContractEvent],
    payer_is_contract: bool,
) -> Result<(), &'static str> {
    let wanted = expected_for(p, payer_is_contract);
    if p.asset.is_some() {
        for (x, (actual, expected)) in p
            .items
            .as_ref()
            .iter()
            .filter(|x| x.payee != p.payer)
            .zip(events.iter().zip(&wanted))
        {
            check_route(
                actual.contract_id.as_ref().map(|c| c.0.0),
                expected.contract_id.as_ref().map(|c| c.0.0),
                x.payee.1,
                x.payee_mux_id.map(|v| v.0),
                actual.body == expected.body,
            )?;
        }
    }
    if events != wanted {
        return Err("PAYOUT_MISMATCH");
    }
    Ok(())
}
