use super::*;
pub fn items(e: &Env, payer: &Address, items: &Vec<Item>) -> Result<(), Error> {
    hash::account(payer)?;
    if items.len() != 3 {
        return Err(Error::InvalidItems);
    }
    let mut total = 0u64;
    for (i, x) in items.iter().enumerate() {
        hash::account(&x.payee)?;
        if x.slot != i as u32
            || x.price == 0
            || x.payee == *payer
            || items
                .iter()
                .take(i)
                .any(|y| x.source == y.source || x.payee == y.payee || x.musician == y.musician)
        {
            return Err(Error::InvalidItems);
        }
        if e.ledger().timestamp() >= x.accept_before {
            return Err(Error::Expired);
        }
        total = total.checked_add(x.price).ok_or(Error::InvalidItems)?;
    }
    Ok(())
}
pub fn consents(e: &Env, digest: &BytesN<32>, items: &Vec<Item>) {
    for x in items.iter() {
        let mut message = hash::consent(e, digest, x.slot as u8);
        if hash::account(&x.payee).unwrap() == x.musician {
            message = hash::wallet_consent(e, &message);
        }
        e.crypto()
            .ed25519_verify(&x.musician, &message, &x.signature)
    }
}
