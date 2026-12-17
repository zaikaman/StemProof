use super::*;
pub fn items(e: &Env, payer: &Address, items: &Vec<StandingItem>) -> Result<(), Error> {
    hash::account(payer)?;
    if items.len() != 3 {
        return Err(Error::InvalidItems);
    }
    let mut paid_count = 0u32;
    let mut total = 0u64;
    for (i, x) in items.iter().enumerate() {
        hash::account(&x.payee)?;
        let self_owned = x.payee == *payer;
        if x.slot != i as u32
            || x.allowed_flags > 255
            || x.granted_flags > 255
            || x.use_code != 1
            || x.valid_from >= x.valid_until
            || (self_owned && x.price != 0)
            || (!self_owned && x.min_price == 0)
            || items.iter().take(i).any(|y| {
                x.source == y.source
                    || (!(self_owned && y.payee == *payer)
                        && (x.payee == y.payee || x.musician == y.musician))
            })
        {
            return Err(Error::InvalidItems);
        }
        if !self_owned {
            if x.price < x.min_price {
                return Err(Error::PriceTooLow);
            }
            paid_count += 1;
            total = total.checked_add(x.price).ok_or(Error::InvalidItems)?;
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
    }
    if paid_count == 0 || total == 0 {
        return Err(Error::InvalidItems);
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
