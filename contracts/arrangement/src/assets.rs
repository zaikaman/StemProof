use super::*;
use soroban_sdk::{Bytes, MuxedAddress, xdr::FromXdr};

#[contractevent]
pub struct SettledV4 {
    #[topic]
    pub order_id: BytesN<32>,
    pub digest: BytesN<32>,
    pub asset: Address,
    pub settlement_mode: u32,
    pub payee_mux_ids: Vec<Option<u64>>,
}

pub fn target(e: &Env, x: &StandingItemV4) -> Result<MuxedAddress, Error> {
    let Some(id) = x.payee_mux_id else {
        hash::account(&x.payee).map_err(|_| Error::InvalidPayeeTarget)?;
        return Ok((&x.payee).into());
    };
    let contract = hash::contract_id(&x.payee).map_err(|_| Error::InvalidPayeeTarget)?;
    // CAP-84 ScVal::Address(ScAddress::MuxedContract { id, contract_id }).
    let mut encoded = Bytes::from_slice(e, &[0, 0, 0, 18, 0, 0, 0, 5]);
    encoded.extend_from_slice(&id.to_be_bytes());
    encoded.append(contract.as_bytes());
    MuxedAddress::from_xdr(e, &encoded).map_err(|_| Error::InvalidPayeeTarget)
}
