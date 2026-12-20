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
fn event(id: [u8; 32], topics: Vec<ScVal>, data: ScVal) -> ContractEvent {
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
pub fn expected<I: stemproof_package::grant::OrderItems>(p: &Purchase<I>) -> Vec<ContractEvent> {
    let mut events = Vec::with_capacity(4);
    for x in p.items.as_ref().iter().filter(|x| x.payee != p.payer) {
        events.push(event(
            p.native_sac.0,
            vec![
                symbol("transfer").into(),
                account(p.payer.0),
                account(x.payee.0),
                ScVal::String(ScString("native".try_into().unwrap())),
            ],
            i128::from(x.price.0).into(),
        ))
    }
    events.push(event(
        p.checkout.0,
        vec![symbol("settled").into(), bytes(&p.order_id.0)],
        bytes(&order(p).0),
    ));
    events
}
pub fn check<I: stemproof_package::grant::OrderItems>(
    p: &Purchase<I>,
    events: &[ContractEvent],
) -> Result<(), &'static str> {
    if events != expected(p) {
        return Err("PAYOUT_MISMATCH");
    }
    Ok(())
}
