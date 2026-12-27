#![no_std]

pub mod policy;
pub mod types;
pub mod webauthn;

use soroban_sdk::{
    Address, Bytes, BytesN, Env, Vec,
    auth::{Context, CustomAccountInterface},
    contract, contractevent, contractimpl,
    crypto::Hash,
};

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DelegateAdded {
    #[topic]
    pub delegate: BytesN<32>,
    pub role: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct DelegateRevoked {
    #[topic]
    pub delegate: BytesN<32>,
    pub active: bool,
}
use types::{
    AccountKey, AccountSignatures, BudgetPolicy, CampaignInfo, DelegateGrant,
    MAX_CREDENTIAL_ID_BYTES, ROLE_SUPERVISOR_AGENT, SmartAccountError,
};

#[contract]
pub struct CampaignSmartAccount;

fn delegate_challenge_hash(
    env: &Env,
    delegate_pubkey: &BytesN<32>,
    nonce: u64,
    payload: &Hash<32>,
) -> BytesN<32> {
    let mut preimage = Bytes::new(env);
    preimage.extend_from_slice(b"StemProof/v4/delegate_challenge\0");
    preimage.extend_from_array(&env.ledger().network_id().to_array());
    let self_bytes = env.current_contract_address().to_string().to_bytes();
    preimage.append(&self_bytes);
    preimage.extend_from_array(&delegate_pubkey.to_array());
    preimage.extend_from_array(&nonce.to_be_bytes());
    preimage.extend_from_array(&payload.to_array());
    env.crypto().sha256(&preimage).into()
}

fn passkey_challenge_hash(env: &Env, nonce: &BytesN<32>) -> BytesN<32> {
    let mut preimage = Bytes::new(env);
    preimage.extend_from_slice(b"StemProof/v4/passkey_challenge\0");
    preimage.extend_from_array(&env.ledger().network_id().to_array());
    let self_bytes = env.current_contract_address().to_string().to_bytes();
    preimage.append(&self_bytes);
    preimage.extend_from_array(&nonce.to_array());
    env.crypto().sha256(&preimage).into()
}

#[contractimpl]
impl CampaignSmartAccount {
    #[allow(clippy::too_many_arguments)]
    pub fn __constructor(
        env: Env,
        root_passkey: BytesN<65>,
        credential_id: Bytes,
        campaign_id: BytesN<32>,
        expires_at: u64,
        allowed_contracts: Vec<Address>,
        budgets: Vec<(Address, BudgetPolicy)>,
        relying_party: (BytesN<32>, BytesN<32>),
    ) -> Result<(), SmartAccountError> {
        if env.storage().instance().has(&AccountKey::RootPasskey) {
            return Err(SmartAccountError::AlreadyInitialized);
        }
        // Uncompressed SEC1 secp256r1 public key prefix must be 0x04.
        if root_passkey.get(0) != Some(0x04) {
            return Err(SmartAccountError::InvalidRootPasskey);
        }
        if credential_id.is_empty() || credential_id.len() > MAX_CREDENTIAL_ID_BYTES {
            return Err(SmartAccountError::InvalidRootPasskey);
        }
        let zero = BytesN::from_array(&env, &[0; 32]);
        if relying_party.0 == zero || relying_party.1 == zero {
            return Err(SmartAccountError::InvalidRootPasskey);
        }
        env.storage()
            .instance()
            .set(&AccountKey::RelyingParty, &relying_party);
        if budgets.is_empty() {
            return Err(SmartAccountError::InvalidBudget);
        }
        for (asset, policy) in budgets.iter() {
            if policy.cap <= 0
                || policy.max_per_order <= 0
                || policy.max_per_order > policy.cap
                || policy.spent != 0
            {
                return Err(SmartAccountError::InvalidBudget);
            }
            env.storage()
                .instance()
                .set(&AccountKey::Budget(asset), &policy);
        }
        for allowed in allowed_contracts.iter() {
            env.storage()
                .instance()
                .set(&AccountKey::AllowedContract(allowed), &true);
        }
        env.storage()
            .instance()
            .set(&AccountKey::RootPasskey, &root_passkey);
        env.storage()
            .instance()
            .set(&AccountKey::CredentialId, &credential_id);
        env.storage()
            .instance()
            .set(&AccountKey::CampaignId, &campaign_id);
        env.storage()
            .instance()
            .set(&AccountKey::ExpiresAt, &expires_at);
        Ok(())
    }

    pub fn add_delegate(
        env: Env,
        delegate_pubkey: BytesN<32>,
        grant: DelegateGrant,
    ) -> Result<(), SmartAccountError> {
        env.current_contract_address().require_auth();
        if grant.role > ROLE_SUPERVISOR_AGENT
            || grant.cap <= 0
            || grant.max_per_order <= 0
            || grant.max_per_order > grant.cap
            || grant.spent != 0
            || !grant.active
        {
            return Err(SmartAccountError::InvalidDelegate);
        }
        let expires_at: u64 = env
            .storage()
            .instance()
            .get(&AccountKey::ExpiresAt)
            .ok_or(SmartAccountError::NotInitialized)?;
        if grant.expires_at == 0 || grant.expires_at > expires_at {
            return Err(SmartAccountError::DelegateExpired);
        }
        env.storage()
            .persistent()
            .set(&AccountKey::Delegate(delegate_pubkey.clone()), &grant);
        DelegateAdded {
            delegate: delegate_pubkey,
            role: grant.role,
        }
        .publish(&env);
        Ok(())
    }

    pub fn revoke_delegate(env: Env, delegate_pubkey: BytesN<32>) -> Result<(), SmartAccountError> {
        env.current_contract_address().require_auth();
        let key = AccountKey::Delegate(delegate_pubkey.clone());
        let mut grant: DelegateGrant = env
            .storage()
            .persistent()
            .get(&key)
            .ok_or(SmartAccountError::DelegateNotFound)?;
        grant.active = false;
        env.storage().persistent().set(&key, &grant);
        DelegateRevoked {
            delegate: delegate_pubkey,
            active: false,
        }
        .publish(&env);
        Ok(())
    }

    pub fn get_budget(env: Env, asset: Address) -> Option<BudgetPolicy> {
        env.storage().instance().get(&AccountKey::Budget(asset))
    }

    pub fn get_delegate(env: Env, delegate_pubkey: BytesN<32>) -> Option<DelegateGrant> {
        env.storage()
            .persistent()
            .get(&AccountKey::Delegate(delegate_pubkey))
    }

    pub fn is_contract_allowed(env: Env, contract: Address) -> bool {
        env.storage()
            .instance()
            .get(&AccountKey::AllowedContract(contract))
            .unwrap_or(false)
    }

    pub fn get_campaign_info(env: Env) -> Result<CampaignInfo, SmartAccountError> {
        Ok(CampaignInfo {
            root_passkey: env
                .storage()
                .instance()
                .get(&AccountKey::RootPasskey)
                .ok_or(SmartAccountError::NotInitialized)?,
            credential_id: env
                .storage()
                .instance()
                .get(&AccountKey::CredentialId)
                .ok_or(SmartAccountError::NotInitialized)?,
            campaign_id: env
                .storage()
                .instance()
                .get(&AccountKey::CampaignId)
                .ok_or(SmartAccountError::NotInitialized)?,
            expires_at: env
                .storage()
                .instance()
                .get(&AccountKey::ExpiresAt)
                .ok_or(SmartAccountError::NotInitialized)?,
        })
    }
}

#[contractimpl]
impl CustomAccountInterface for CampaignSmartAccount {
    type Signature = AccountSignatures;
    type Error = SmartAccountError;

    fn __check_auth(
        env: Env,
        signature_payload: Hash<32>,
        signatures: AccountSignatures,
        auth_contexts: Vec<Context>,
    ) -> Result<(), SmartAccountError> {
        match signatures {
            AccountSignatures::Passkey(webauthn_sig) => {
                let root_passkey: BytesN<65> = env
                    .storage()
                    .instance()
                    .get(&AccountKey::RootPasskey)
                    .ok_or(SmartAccountError::NotInitialized)?;
                let used_key = AccountKey::UsedChallenge(passkey_challenge_hash(
                    &env,
                    &webauthn_sig.challenge_nonce,
                ));
                if env.storage().persistent().has(&used_key) {
                    return Err(SmartAccountError::ChallengeReplayed);
                }
                webauthn::verify_passkey(&env, &root_passkey, &signature_payload, &webauthn_sig)?;
                policy::enforce_contexts(&env, &auth_contexts, true, None)?;
                env.storage().persistent().set(&used_key, &true);
                Ok(())
            }
            AccountSignatures::Delegate(del_sig) => {
                let del_key = AccountKey::Delegate(del_sig.delegate_pubkey.clone());
                let mut grant: DelegateGrant = env
                    .storage()
                    .persistent()
                    .get(&del_key)
                    .ok_or(SmartAccountError::DelegateNotFound)?;
                if !grant.active {
                    return Err(SmartAccountError::DelegateRevoked);
                }
                if env.ledger().timestamp() >= grant.expires_at {
                    return Err(SmartAccountError::DelegateExpired);
                }
                if del_sig.nonce < grant.nonce {
                    return Err(SmartAccountError::ChallengeReplayed);
                }
                let used_key = AccountKey::UsedChallenge(delegate_challenge_hash(
                    &env,
                    &del_sig.delegate_pubkey,
                    del_sig.nonce,
                    &signature_payload,
                ));
                if env.storage().persistent().has(&used_key) {
                    return Err(SmartAccountError::ChallengeReplayed);
                }
                let payload_bytes = Bytes::from_array(&env, &signature_payload.to_array());
                env.crypto().ed25519_verify(
                    &del_sig.delegate_pubkey,
                    &payload_bytes,
                    &del_sig.signature,
                );
                policy::enforce_contexts(&env, &auth_contexts, false, Some(&mut grant))?;
                grant.nonce = del_sig.nonce.saturating_add(1);
                env.storage().persistent().set(&del_key, &grant);
                env.storage().persistent().set(&used_key, &true);
                Ok(())
            }
        }
    }
}

#[cfg(test)]
mod test;
