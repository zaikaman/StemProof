use crate::types::{
    AccountKey, BudgetPolicy, DelegateGrant, PRIVATE_OFFER_FLAG, SmartAccountError,
};
use soroban_sdk::{
    Address, Env, Map, MuxedAddress, Symbol, TryFromVal, Val, Vec,
    auth::{Context, ContractContext},
};

const INVALID: SmartAccountError = SmartAccountError::UnsupportedContext;

fn arg<T: TryFromVal<Env, Val>>(
    env: &Env,
    ctx: &ContractContext,
    i: u32,
) -> Result<T, SmartAccountError> {
    T::try_from_val(env, &ctx.args.get(i).ok_or(INVALID)?).map_err(|_| INVALID)
}

fn transfer(
    env: &Env,
    ctx: &ContractContext,
    payer: &Address,
) -> Result<(MuxedAddress, i128), SmartAccountError> {
    if ctx.fn_name != Symbol::new(env, "transfer")
        || ctx.args.len() != 3
        || arg::<Address>(env, ctx, 0)? != *payer
    {
        return Err(INVALID);
    }
    Ok((arg(env, ctx, 1)?, arg(env, ctx, 2)?))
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

    // Soroban flattens one authorization tree in preorder. Require the root
    // itself to be the checkout and consume exactly its expected SAC payouts.
    let payer = env.current_contract_address();
    let Some(Context::Contract(root)) = auth_contexts.first() else {
        return Err(INVALID);
    };
    if root.contract == payer {
        return if is_passkey && auth_contexts.len() == 1 {
            Ok(())
        } else {
            Err(SmartAccountError::InvalidAuth)
        };
    }
    if root.fn_name == Symbol::new(env, "transfer") {
        if !is_passkey || auth_contexts.len() != 1 {
            return Err(INVALID);
        }
        let (_, amount) = transfer(env, &root, &payer)?;
        return debit_account_budget(env, &root.contract, amount);
    }
    if !env
        .storage()
        .instance()
        .get::<_, bool>(&AccountKey::AllowedContract(root.contract.clone()))
        .unwrap_or(false)
    {
        return Err(SmartAccountError::ContractNotAllowed);
    }
    let v4 = root.fn_name == Symbol::new(env, "checkout_v4");
    if (!v4 && root.fn_name != Symbol::new(env, "checkout"))
        || root.args.len() != if v4 { 8 } else { 3 }
        || arg::<Address>(env, &root, 0)? != payer
    {
        return Err(INVALID);
    }
    // Modes 1/2 publish zero placeholders and prove no upper spend bound.
    // Neither a missing transfer nor that placeholder can satisfy a budget.
    if v4 && arg::<u32>(env, &root, 3)? != 0 {
        return Err(SmartAccountError::InvalidBudget);
    }
    let mut asset = if v4 {
        Some(arg::<Address>(env, &root, 2)?)
    } else {
        None
    };
    let items: Vec<Val> = arg(env, &root, if v4 { 4 } else { 2 })?;
    let mut next = 1;
    let mut total = 0i128;
    for raw in items.iter() {
        let item = Map::<Symbol, Val>::try_from_val(env, &raw).map_err(|_| INVALID)?;
        let field = |name| item.get(Symbol::new(env, name)).ok_or(INVALID);
        let flags = |name| u32::try_from_val(env, &field(name)?).map_err(|_| INVALID);
        if let Some(d) = delegate.as_deref() {
            if flags("allowed_flags")? & PRIVATE_OFFER_FLAG != 0 && d.require_human_for_private {
                return Err(SmartAccountError::HumanApprovalRequired);
            }
            if flags("granted_flags")? & d.required_rights_mask != d.required_rights_mask {
                return Err(SmartAccountError::RightsMaskMismatch);
            }
        }
        let payee = Address::try_from_val(env, &field("payee")?).map_err(|_| INVALID)?;
        let price = u64::try_from_val(env, &field("price")?).map_err(|_| INVALID)?;
        if payee == payer && price == 0 {
            continue;
        }
        let mux = if v4 {
            Option::<u64>::try_from_val(env, &field("payee_mux_id")?).map_err(|_| INVALID)?
        } else {
            None
        };
        let Some(Context::Contract(child)) = auth_contexts.get(next) else {
            return Err(INVALID);
        };
        let (target, amount) = transfer(env, &child, &payer)?;
        if asset.get_or_insert(child.contract.clone()) != &child.contract
            || target.address() != payee
            || target.id() != mux
            || amount <= 0
            || amount != i128::from(price)
        {
            return Err(INVALID);
        }
        total = total
            .checked_add(amount)
            .ok_or(SmartAccountError::BudgetExceeded)?;
        next += 1;
    }
    if next != auth_contexts.len() || total == 0 {
        return Err(INVALID);
    }
    debit_account_budget(env, &asset.ok_or(INVALID)?, total)?;
    if let Some(d) = delegate {
        if total > d.max_per_order {
            return Err(SmartAccountError::OrderCapExceeded);
        }
        d.spent = d
            .spent
            .checked_add(total)
            .filter(|&n| n <= d.cap)
            .ok_or(SmartAccountError::BudgetExceeded)?;
    }
    Ok(())
}
