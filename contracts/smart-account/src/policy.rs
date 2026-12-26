use crate::types::{
    AccountKey, BudgetPolicy, DelegateGrant, PRIVATE_OFFER_FLAG, SmartAccountError,
};
use soroban_sdk::{
    Address, Env, Map, Symbol, TryFromVal, Val, Vec,
    auth::{Context, ContractContext},
};

fn is_checkout_fn(fn_name: &Symbol, env: &Env) -> bool {
    *fn_name == Symbol::new(env, "checkout") || *fn_name == Symbol::new(env, "checkout_v4")
}

fn is_transfer_fn(fn_name: &Symbol, env: &Env) -> bool {
    *fn_name == Symbol::new(env, "transfer")
}

fn inspect_checkout_items(
    env: &Env,
    ctx: &ContractContext,
    delegate: Option<&DelegateGrant>,
) -> Result<(bool, i128), SmartAccountError> {
    // v2/v3 checkout: (payer, order_id, items)
    // v4 checkout_v4: (payer, order_id, asset, settlement_mode, items, ...)
    let items_idx = if ctx.fn_name == Symbol::new(env, "checkout_v4") && ctx.args.len() >= 5 {
        4
    } else if ctx.args.len() >= 3 {
        2
    } else {
        return Err(SmartAccountError::UnsupportedContext);
    };
    let items_val = ctx
        .args
        .get(items_idx)
        .ok_or(SmartAccountError::UnsupportedContext)?;
    let items = Vec::<Val>::try_from_val(env, &items_val)
        .map_err(|_| SmartAccountError::UnsupportedContext)?;

    let allowed_sym = Symbol::new(env, "allowed_flags");
    let granted_sym = Symbol::new(env, "granted_flags");
    let price_sym = Symbol::new(env, "price");

    let mut total_price: i128 = 0;
    let mut has_private = false;
    for raw_item in items.iter() {
        let map = Map::<Symbol, Val>::try_from_val(env, &raw_item)
            .map_err(|_| SmartAccountError::UnsupportedContext)?;
        let allowed_flags = map
            .get(allowed_sym.clone())
            .and_then(|v| u32::try_from_val(env, &v).ok())
            .unwrap_or(0);
        let granted_flags = map
            .get(granted_sym.clone())
            .and_then(|v| u32::try_from_val(env, &v).ok())
            .unwrap_or(0);
        let price = map
            .get(price_sym.clone())
            .and_then(|v| u64::try_from_val(env, &v).ok())
            .ok_or(SmartAccountError::UnsupportedContext)?;
        total_price = total_price
            .checked_add(i128::from(price))
            .ok_or(SmartAccountError::BudgetExceeded)?;

        if allowed_flags & PRIVATE_OFFER_FLAG != 0 {
            has_private = true;
            if let Some(d) = delegate
                && d.require_human_for_private
            {
                return Err(SmartAccountError::HumanApprovalRequired);
            }
        }
        if let Some(d) = delegate
            && d.required_rights_mask != 0
            && (granted_flags & d.required_rights_mask) != d.required_rights_mask
        {
            return Err(SmartAccountError::RightsMaskMismatch);
        }
    }
    Ok((has_private, total_price))
}

fn debit_account_budget(env: &Env, asset: &Address, amount: i128) -> Result<(), SmartAccountError> {
    if amount <= 0 {
        return Err(SmartAccountError::InvalidBudget);
    }
    let key = AccountKey::Budget(asset.clone());
    let mut budget: BudgetPolicy = env
        .storage()
        .instance()
        .get(&key)
        .ok_or(SmartAccountError::MissingBudget)?;
    if amount > budget.max_per_order {
        return Err(SmartAccountError::OrderCapExceeded);
    }
    let next_spent = budget
        .spent
        .checked_add(amount)
        .ok_or(SmartAccountError::BudgetExceeded)?;
    if next_spent > budget.cap {
        return Err(SmartAccountError::BudgetExceeded);
    }
    budget.spent = next_spent;
    env.storage().instance().set(&key, &budget);
    Ok(())
}

/// Enforce account expiry, allowed contracts, delegate rights/private lock,
/// per-order caps, and cumulative budgets atomically.
///
/// If downstream contract execution fails after `__check_auth` returns `Ok(())`,
/// Soroban rolls back all `spent` mutations automatically.
pub fn enforce_contexts(
    env: &Env,
    auth_contexts: &Vec<Context>,
    is_passkey: bool,
    delegate: Option<&mut DelegateGrant>,
) -> Result<(), SmartAccountError> {
    let expires_at: u64 = env
        .storage()
        .instance()
        .get(&AccountKey::ExpiresAt)
        .ok_or(SmartAccountError::NotInitialized)?;
    if env.ledger().timestamp() >= expires_at {
        return Err(SmartAccountError::AccountExpired);
    }

    let self_addr = env.current_contract_address();
    let mut saw_transfer = false;
    let mut transfer_total: i128 = 0;
    let mut items_total_sum: i128 = 0;

    for ctx_val in auth_contexts.iter() {
        let Context::Contract(ctx) = ctx_val else {
            return Err(SmartAccountError::UnsupportedContext);
        };

        if ctx.contract == self_addr {
            if !is_passkey {
                return Err(SmartAccountError::InvalidAuth);
            }
            continue;
        }

        let is_allowed: bool = env
            .storage()
            .instance()
            .get(&AccountKey::AllowedContract(ctx.contract.clone()))
            .unwrap_or(false);
        if !is_allowed && !is_transfer_fn(&ctx.fn_name, env) {
            return Err(SmartAccountError::ContractNotAllowed);
        }

        if is_transfer_fn(&ctx.fn_name, env) {
            // Token contract must have an explicit Budget entry to be spendable.
            if ctx.args.len() != 3 {
                return Err(SmartAccountError::UnsupportedContext);
            }
            let amount_val = ctx
                .args
                .get(2)
                .ok_or(SmartAccountError::UnsupportedContext)?;
            let amount = i128::try_from_val(env, &amount_val)
                .map_err(|_| SmartAccountError::UnsupportedContext)?;
            debit_account_budget(env, &ctx.contract, amount)?;
            saw_transfer = true;
            transfer_total = transfer_total
                .checked_add(amount)
                .ok_or(SmartAccountError::BudgetExceeded)?;
            continue;
        }

        if is_checkout_fn(&ctx.fn_name, env) {
            let (_has_private, items_total) =
                inspect_checkout_items(env, &ctx, delegate.as_deref())?;
            items_total_sum = items_total_sum
                .checked_add(items_total)
                .ok_or(SmartAccountError::BudgetExceeded)?;
        }
    }

    let checkout_total = if saw_transfer {
        transfer_total
    } else {
        items_total_sum
    };

    if let Some(d) = delegate
        && checkout_total > 0
    {
        if checkout_total > d.max_per_order {
            return Err(SmartAccountError::OrderCapExceeded);
        }
        let next_delegate_spent = d
            .spent
            .checked_add(checkout_total)
            .ok_or(SmartAccountError::BudgetExceeded)?;
        if next_delegate_spent > d.cap {
            return Err(SmartAccountError::BudgetExceeded);
        }
        d.spent = next_delegate_spent;
    }

    Ok(())
}
