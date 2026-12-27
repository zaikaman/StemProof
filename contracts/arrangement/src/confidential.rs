//! OpenZeppelin stellar-confidential 0.8.0 TransferData travels unchanged as XDR.
//! One proof spends one opening. Never split an order into independent sends.
use super::*;
use soroban_sdk::{Bytes, contractclient};

#[contractclient(name = "TokenClient")]
#[allow(dead_code)]
trait ConfidentialToken {
    fn confidential_transfer(e: Env, from: Address, to: Address, data: Bytes);
}

pub fn checkout(
    e: &Env,
    payer: &Address,
    id: &BytesN<32>,
    asset: &Address,
    items: &Vec<StandingItemV4>,
    keys: &Vec<BytesN<1312>>,
    payload: Option<Bytes>,
    zk_proof: Option<Bytes>,
    mode: u32,
) -> Result<BytesN<32>, Error> {
    if mode != 2 && zk_proof.is_some() {
        return Err(Error::InvalidItems);
    }
    if !e
        .storage()
        .instance()
        .has(&Key::ConfidentialAsset(asset.clone()))
    {
        return Err(Error::AssetNotAllowed);
    }
    let data = payload.ok_or(Error::ConfidentialProofInvalid)?;
    let x = validate::confidential(e, payer, id, items, &data)?;
    if mode == 2 {
        let proof = zk_proof.ok_or(Error::ZkInputMismatch)?;
        zk::verify(e, payer, id, asset, &x, &data, &proof)?;
    }
    validate::grants_v4(e, asset, payer, items, keys)?;
    let digest = hash::order_v4_mode(e, asset, payer, id, items, mode)?;
    reserve(e, payer, id, &digest)?;
    // Reject every remote error, including ABI/return type mismatches. Returning
    // a contract error rolls back the marker and all nested state changes.
    if !matches!(
        TokenClient::new(e, asset).try_confidential_transfer(payer, &x.payee, &data),
        Ok(Ok(()))
    ) {
        return Err(Error::ConfidentialProofInvalid);
    }
    assets::SettledV4 {
        order_id: id.clone(),
        digest: digest.clone(),
        asset: asset.clone(),
        settlement_mode: mode,
        payee_mux_ids: soroban_sdk::vec![e, None],
    }
    .publish(e);
    Ok(digest)
}

fn reserve(e: &Env, payer: &Address, id: &BytesN<32>, digest: &BytesN<32>) -> Result<(), Error> {
    let key = Key::Order(payer.clone(), id.clone());
    let store = e.storage().persistent();
    if let Some(marker) = store.get::<_, Marker>(&key) {
        return Err(if marker.digest == *digest {
            Error::AlreadySettled
        } else {
            Error::OrderConflict
        });
    }
    store.set(
        &key,
        &Marker {
            digest: digest.clone(),
            ledger: e.ledger().sequence(),
        },
    );
    Ok(())
}
