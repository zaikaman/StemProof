use super::*;
pub fn items(e: &Env, payer: &Address, items: &Vec<StandingItem>) -> Result<(), Error> {
    hash::account(payer)?;
    if items.len() != 3 {
        return Err(Error::InvalidItems);
    }
    let mut total = 0u64;
    for (i, x) in items.iter().enumerate() {
        hash::account(&x.payee)?;
        if x.slot != i as u32
            || x.min_price == 0
            || x.allowed_flags > 255
            || x.granted_flags > 255
            || x.use_code != 1
            || x.valid_from >= x.valid_until
            || x.payee == *payer
            || items
                .iter()
                .take(i)
                .any(|y| x.source == y.source || x.payee == y.payee || x.musician == y.musician)
        {
            return Err(Error::InvalidItems);
        }
        if x.price < x.min_price {
            return Err(Error::PriceTooLow);
        }
        if x.granted_flags & !x.allowed_flags != 0 {
            return Err(Error::PermissionExceeded);
        }
        if e.ledger().timestamp() < x.valid_from {
            return Err(Error::NotYetValid);
        }
        if e.ledger().timestamp() >= x.valid_until {
            return Err(Error::Expired);
        }
        total = total.checked_add(x.price).ok_or(Error::InvalidItems)?;
    }
    Ok(())
}
pub fn grants(e: &Env, asset: &Address, items: &Vec<StandingItem>) -> Result<(), Error> {
    for x in items.iter() {
        let digest = hash::standing_grant(e, asset, &x)?;
        let message = if hash::account(&x.payee)? == x.musician {
            hash::wallet_grant(e, &digest)
        } else {
            digest.into()
        };
        e.crypto()
            .ed25519_verify(&x.musician, &message, &x.grant_signature)
    }
    Ok(())
}
