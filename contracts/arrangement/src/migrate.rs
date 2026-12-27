use super::*;
use soroban_sdk::{Bytes, ContractExecutable, Executable, String, contracttype};

const INVALID: Error = Error::MigrationInvariantFailed;
const DENIED: Error = Error::UpgradeUnauthorized;

// The direct instance owns exactly one executable reference. Only its constructor
// can enroll members. Their admin is the owner contract, never an operator key.
#[contracttype]
#[derive(Clone)]
pub enum FleetAdmin {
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

#[cfg(not(test))]
pub fn initialize(
    e: &Env,
    native: Address,
    usdc: Address,
    admin: Option<FleetAdmin>,
) -> Result<(), Error> {
    hash::contract_id(&native)?;
    hash::contract_id(&usdc)?;
    if native == usdc {
        return Err(Error::AssetNotAllowed);
    }
    let store = e.storage().instance();
    store.set(&Key::Native, &native);
    store.set(&Key::AllowedAsset(native.clone()), &true);
    store.set(&Key::AllowedAsset(usdc.clone()), &true);
    store.set(&Key::SchemaVersion, &4u32);
    let Some(admin) = admin else { return Ok(()) };
    store.set(&Key::FleetAdmin, &admin);
    match admin {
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
                        &usdc,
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

fn admin(e: &Env) -> Result<FleetAdmin, Error> {
    e.storage().instance().get(&Key::FleetAdmin).ok_or(DENIED)
}

// Historical Order and PqKey encodings do not change. Never enumerate, rewrite
// or refresh them during an upgrade. Only the version of instance data advances.
fn bump(e: &Env, expected: u32) -> Result<u32, Error> {
    if version(e)? != expected {
        return Err(INVALID);
    }
    let next = expected.checked_add(1).ok_or(INVALID)?;
    e.storage().instance().set(&Key::SchemaVersion, &next);
    Ok(next)
}

pub fn advance(e: &Env, expected: u32, target: BytesN<32>) -> Result<u32, Error> {
    let FleetAdmin::Member(owner, _) = admin(e)? else {
        return Err(DENIED);
    };
    owner.require_auth();
    if current_hash(e)? != target {
        return Err(INVALID);
    }
    bump(e, expected)
}

pub fn upgrade(e: &Env, target: BytesN<32>, data: Bytes) -> Result<u32, Error> {
    let FleetAdmin::Council(first, second, count) = admin(e)? else {
        return Err(DENIED);
    };
    first.require_auth();
    second.require_auth();
    let prior = current_hash(e)?;
    let version = version(e)?;
    let mut expected = Bytes::from_slice(e, &version.to_be_bytes());
    expected.append(prior.as_bytes());
    let fleet = members(e);
    let tag = tag(e);
    if data != expected
        || target == prior
        || fleet.len() != count
        || e.executable_refs().get(&tag) != Some(prior.clone())
    {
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
