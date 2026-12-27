use super::*;
use soroban_sdk::{Bytes, ContractExecutable, Executable, String, contracttype};

const INVALID: Error = Error::MigrationInvariantFailed;
const DENIED: Error = Error::UpgradeUnauthorized;
const MAX_ASSETS: u32 = 16;

// Governance(first, second) authorizes a single upgradeable contract (2-of-2).
// Council(first, second, count) owns one executable reference and deploys 1..=8
// Member instances whose admin is the root contract, never an operator key.
#[contracttype]
#[derive(Clone)]
pub enum FleetAdmin {
    Governance(Address, Address),
    Council(Address, Address, u32),
    Member(Address, u32),
}

fn tag(e: &Env) -> String {
    String::from_str(e, "checkout")
}

fn current_hash(e: &Env) -> Result<BytesN<32>, Error> {
    match e.current_contract_address().executable() {
        Some(Executable::Wasm(hash)) => Ok(hash),
        _ => Err(INVALID),
    }
}

fn validate_assets(
    native: &Address,
    allowed_assets: &Vec<Address>,
    confidential_assets: &Vec<Address>,
) -> Result<(), Error> {
    hash::contract_id(native)?;
    if allowed_assets.is_empty()
        || allowed_assets.len() > MAX_ASSETS
        || confidential_assets.len() > MAX_ASSETS
    {
        return Err(Error::AssetNotAllowed);
    }
    let mut has_native = false;
    for (i, asset) in allowed_assets.iter().enumerate() {
        hash::contract_id(&asset)?;
        if allowed_assets.iter().take(i).any(|seen| seen == asset) {
            return Err(Error::AssetNotAllowed);
        }
        if asset == *native {
            has_native = true;
        }
    }
    if !has_native {
        return Err(Error::AssetNotAllowed);
    }
    for (i, token) in confidential_assets.iter().enumerate() {
        hash::contract_id(&token)?;
        if allowed_assets.iter().any(|allowed| allowed == token)
            || confidential_assets.iter().take(i).any(|seen| seen == token)
        {
            return Err(Error::AssetNotAllowed);
        }
    }
    Ok(())
}

pub fn initialize(
    e: &Env,
    native: Address,
    allowed_assets: Vec<Address>,
    confidential_assets: Vec<Address>,
    admin: Option<FleetAdmin>,
) -> Result<(), Error> {
    validate_assets(&native, &allowed_assets, &confidential_assets)?;
    let store = e.storage().instance();
    store.set(&Key::Native, &native);
    for asset in allowed_assets.iter() {
        store.set(&Key::AllowedAsset(asset), &true);
    }
    for token in confidential_assets.iter() {
        store.set(&Key::ConfidentialAsset(token), &true);
    }
    store.set(&Key::SchemaVersion, &4u32);
    let Some(admin) = admin else { return Ok(()) };
    store.set(&Key::FleetAdmin, &admin);
    match admin {
        FleetAdmin::Governance(first, second) => {
            hash::account(&first)?;
            hash::account(&second)?;
            if first == second {
                return Err(DENIED);
            }
        }
        FleetAdmin::Member(owner, index) => {
            hash::contract_id(&owner)?;
            let mut salt = [0; 32];
            salt[..4].copy_from_slice(&index.to_be_bytes());
            if e.deployer().with_address(owner, salt).deployed_address()
                != e.current_contract_address()
            {
                return Err(DENIED);
            }
        }
        FleetAdmin::Council(first, second, count) => {
            hash::account(&first)?;
            hash::account(&second)?;
            if first == second || !(1..=8).contains(&count) {
                return Err(DENIED);
            }
            let owner = e.current_contract_address();
            let tag = tag(e);
            e.executable_refs().set(&tag, &current_hash(e)?);
            let mut fleet = Vec::new(e);
            for index in 0..count {
                let mut salt = [0; 32];
                salt[..4].copy_from_slice(&index.to_be_bytes());
                let reference = soroban_sdk::ContractExecutableRef {
                    owner: owner.clone(),
                    tag: tag.clone(),
                };
                fleet.push_back(e.deployer().with_current_contract(salt).deploy_contract(
                    ContractExecutable::ExternalRef(reference),
                    (
                        &native,
                        &allowed_assets,
                        &confidential_assets,
                        Some(FleetAdmin::Member(owner.clone(), index)),
                    ),
                ));
            }
            store.set(&Key::FleetMembers, &fleet);
        }
    }
    Ok(())
}

pub fn version(e: &Env) -> Result<u32, Error> {
    e.storage()
        .instance()
        .get(&Key::SchemaVersion)
        .ok_or(INVALID)
}

pub fn members(e: &Env) -> Vec<Address> {
    e.storage()
        .instance()
        .get(&Key::FleetMembers)
        .unwrap_or_else(|| Vec::new(e))
}

fn admin(e: &Env, denied: Error) -> Result<FleetAdmin, Error> {
    e.storage().instance().get(&Key::FleetAdmin).ok_or(denied)
}

pub(crate) fn authorize_admin(e: &Env, denied: Error) -> Result<FleetAdmin, Error> {
    let role = admin(e, denied)?;
    match &role {
        FleetAdmin::Governance(first, second) | FleetAdmin::Council(first, second, _) => {
            first.require_auth();
            second.require_auth();
        }
        FleetAdmin::Member(owner, _) => {
            owner.require_auth();
        }
    }
    Ok(role)
}

// Historical Order, PqKey and ZkVk encodings do not change. Never enumerate,
// rewrite or refresh them during an upgrade. Only instance SchemaVersion advances.
fn bump(e: &Env, expected: u32) -> Result<u32, Error> {
    if version(e)? != expected {
        return Err(INVALID);
    }
    let next = expected.checked_add(1).ok_or(INVALID)?;
    e.storage().instance().set(&Key::SchemaVersion, &next);
    Ok(next)
}

pub fn advance(e: &Env, expected: u32, target: BytesN<32>) -> Result<u32, Error> {
    let FleetAdmin::Member(owner, _) = admin(e, DENIED)? else {
        return Err(DENIED);
    };
    owner.require_auth();
    if current_hash(e)? != target {
        return Err(INVALID);
    }
    bump(e, expected)
}

pub fn upgrade(e: &Env, target: BytesN<32>, data: Bytes) -> Result<u32, Error> {
    let count = match admin(e, DENIED)? {
        FleetAdmin::Governance(first, second) => {
            first.require_auth();
            second.require_auth();
            None
        }
        FleetAdmin::Council(first, second, count) => {
            first.require_auth();
            second.require_auth();
            Some(count)
        }
        FleetAdmin::Member(_, _) => return Err(DENIED),
    };
    let prior = current_hash(e)?;
    let version = version(e)?;
    let mut expected = Bytes::from_slice(e, &version.to_be_bytes());
    expected.append(prior.as_bytes());
    let fleet = members(e);
    if data != expected || target == prior {
        return Err(INVALID);
    }
    let Some(count) = count else {
        if !fleet.is_empty() {
            return Err(INVALID);
        }
        let next = bump(e, version)?;
        e.deployer()
            .update_current_contract(ContractExecutable::Wasm(target));
        return Ok(next);
    };
    let tag = tag(e);
    if fleet.len() != count || e.executable_refs().get(&tag) != Some(prior.clone()) {
        return Err(INVALID);
    }
    // All calls share one host transaction. Propagate every failure so the
    // reference, all instance versions and the root executable roll back together.
    let next = bump(e, version)?;
    // Migrate under the reviewed prior code. No target instruction can touch
    // persistent data in this transaction.
    for member in fleet.iter() {
        if CheckoutClient::new(e, &member).advance_schema(&version, &prior) != next {
            return Err(INVALID);
        }
    }
    e.executable_refs().set(&tag, &target);
    e.deployer()
        .update_current_contract(ContractExecutable::Wasm(target));
    Ok(next)
}
