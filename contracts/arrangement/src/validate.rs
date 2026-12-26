use super::*;
#[cfg(any(test, feature = "private-offers"))]
const MAX_ALLOWED_FLAGS: u32 = 2047;
#[cfg(not(any(test, feature = "private-offers")))]
const MAX_ALLOWED_FLAGS: u32 = 1023;
pub fn items(e: &Env, payer: &Address, items: &Vec<StandingItem>) -> Result<(), Error> {
    hash::payer_bytes(payer)?;
    if items.is_empty() || items.len() > MAX_LICENSES {
        return Err(Error::InvalidItems);
    }
    let mut paid_count = 0u32;
    let mut total = 0u64;
    for (i, x) in items.iter().enumerate() {
        #[cfg(not(any(test, feature = "v4-pq")))]
        hash::account(&x.payee)?;
        #[cfg(any(test, feature = "v4-pq"))]
        if hash::account(&x.payee).is_err() {
            hash::contract_id(&x.payee)?;
        }
        let self_owned = x.payee == *payer;
        if x.slot != i as u32
            || x.allowed_flags > MAX_ALLOWED_FLAGS
            || (cfg!(any(test, feature = "private-offers"))
                && x.allowed_flags & 1024 != 0
                && (self_owned
                    || x.price != x.min_price
                    || x.granted_flags != (x.allowed_flags & 1023)
                    || hash::account(&x.payee)? != x.musician))
            || x.granted_flags > 1023
            || x.use_code != 1
            || x.valid_from >= x.valid_until
            || (self_owned && x.price != 0)
            || (!self_owned && x.min_price == 0)
            || items.iter().take(i).any(|y| x.source == y.source)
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
pub fn grants(
    e: &Env,
    asset: &Address,
    _payer: &Address,
    items: &Vec<StandingItem>,
) -> Result<(), Error> {
    for x in items.iter() {
        let digest = hash::standing_grant(e, asset, &x)?;
        #[cfg(any(test, feature = "private-offers"))]
        if x.allowed_flags & 1024 != 0 {
            let message = hash::wallet_private(e, &digest, _payer, &x.terms)?;
            e.crypto()
                .ed25519_verify(&x.musician, &message, &x.grant_signature);
            continue;
        }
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

#[cfg(any(test, feature = "v4-pq"))]
pub fn items_v4(
    e: &Env,
    payer: &Address,
    items: &Vec<pq_registry::StandingItemV4>,
) -> Result<(), Error> {
    let mut v3 = Vec::new(e);
    for x in items.iter() {
        assets::target(e, &x)?;
        v3.push_back(x.as_v3());
    }
    self::items(e, payer, &v3)
}

#[cfg(any(test, feature = "v4-pq"))]
pub fn grants_v4(
    e: &Env,
    asset: &Address,
    payer: &Address,
    items: &Vec<pq_registry::StandingItemV4>,
    inline_pq_keys: &Vec<BytesN<1312>>,
) -> Result<(), Error> {
    for x in items.iter() {
        let digest = hash::standing_grant_v4(e, asset, &x)?;
        let is_private = cfg!(any(test, feature = "private-offers")) && x.allowed_flags & 1024 != 0;
        let pq_digest = if is_private {
            let pd = hash::private_grant_digest_v4(e, &digest, payer, &x.terms)?;
            let message = hash::wallet_private_v4(e, &pd);
            e.crypto()
                .ed25519_verify(&x.musician, &message, &x.grant_signature);
            pd
        } else {
            // All v4 public grants (including delegated CAP-84 W-address treasury grants)
            // verify the SEP-53 wallet message so browser wallets can sign safely without raw keys.
            let message = hash::wallet_grant(e, &digest);
            e.crypto()
                .ed25519_verify(&x.musician, &message, &x.grant_signature);
            digest
        };
        pq_registry::verify_item_pq(e, &x.musician, &pq_digest, is_private, &x, inline_pq_keys)?;
    }
    Ok(())
}

#[cfg(any(test, feature = "confidential"))]
pub fn confidential(
    e: &Env,
    payer: &Address,
    id: &BytesN<32>,
    items: &Vec<StandingItemV4>,
    data: &soroban_sdk::Bytes,
) -> Result<StandingItemV4, Error> {
    hash::account(payer)?;
    if items.len() != 1 {
        return Err(Error::InvalidItems);
    }
    let x = items.get_unchecked(0);
    if x.slot != 0
        || x.allowed_flags & 1024 == 0
        || x.allowed_flags > 2047
        || x.granted_flags != x.allowed_flags & 1023
        || x.use_code != 1
        || x.price != 0
        || x.min_price != 0
        || x.payee_mux_id.is_some()
        || x.payee == *payer
        || hash::account(&x.payee)? != x.musician
    {
        return Err(Error::InvalidItems);
    }
    if e.ledger().timestamp() < x.valid_from {
        return Err(Error::NotYetValid);
    }
    if e.ledger().timestamp() >= x.valid_until {
        return Err(Error::Expired);
    }
    // A musician signs exactly this proof, never a transferable zero-price offer.
    if data.is_empty()
        || data.len() > 32768
        || e.crypto().sha256(data).to_bytes() != *id
        || x.terms != *id
    {
        return Err(Error::ConfidentialProofInvalid);
    }
    Ok(x)
}
