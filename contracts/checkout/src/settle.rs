use super::*;
#[inline(always)]
pub(crate) fn replay_decision(same_digest: bool) -> Error {
    if same_digest {
        Error::AlreadySettled
    } else {
        Error::OrderConflict
    }
}
pub fn pay(
    e: &Env,
    asset: &Address,
    payer: &Address,
    id: &BytesN<32>,
    digest: &BytesN<32>,
    items: &Vec<StandingItem>,
) -> Result<(), Error> {
    let key = Key::Order(payer.clone(), id.clone());
    let store = e.storage().persistent();
    if let Some(marker) = store.get::<_, Marker>(&key) {
        return Err(replay_decision(marker.digest == *digest));
    }
    store.set(
        &key,
        &Marker {
            digest: digest.clone(),
            ledger: e.ledger().sequence(),
        },
    );
    let sac = soroban_sdk::token::Client::new(e, asset);
    for x in items.iter() {
        if x.payee != *payer {
            sac.transfer(payer, &x.payee, &i128::from(x.price));
        }
    }
    Ok(())
}
