use ed25519_dalek::VerifyingKey;
use externalize_core::{Network, TrustSet};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use stellar_xdr::{
    Asset, ContractIdPreimage, HashIdPreimage, HashIdPreimageContractId, Limits, WriteXdr,
};
use stemproof_package::{grant::Purchase, scalars::*};
#[derive(Deserialize, serde::Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Musician,
    Editor,
}
#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Signer {
    pub participant_id: Hash,
    pub role: Role,
    pub public_key: Hash,
    pub display_label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payout: Option<Payee>,
}
#[derive(Deserialize, serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct DelegatePin {
    pub pubkey: Hash,
    pub active: bool,
    pub expires_at: Decimal,
    pub max_per_order: Decimal,
    pub spent: Decimal,
    pub cap: Decimal,
}
#[derive(Deserialize, serde::Serialize, Clone, Debug)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct SmartAccountPin {
    pub contract_id: Address<true>,
    pub root_passkey: String,
    pub expires_at: Decimal,
    pub max_per_order: Decimal,
    pub spent: Decimal,
    pub cap: Decimal,
    #[serde(default)]
    pub delegates: Vec<DelegatePin>,
}
#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Policy {
    schema: String,
    pub policy_id: Hash,
    pub issued_at: Decimal,
    network_passphrase: String,
    pub epoch: String,
    pub first_ledger: u32,
    pub last_ledger: u32,
    protocol: u32,
    native_sac: Address<true>,
    checkout: Address<true>,
    pub deployment_wasm_hash: Hash,
    pub validator_file_sha256: Hash,
    #[serde(default)]
    pub signers: Vec<Signer>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pq_policy: Option<crate::pq::PqPolicy>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub allowed_assets: Vec<Address<true>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub smart_accounts: Vec<SmartAccountPin>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub zk_verifying_keys: Vec<Hash>,
}
fn valid_key(raw: &[u8; 32]) -> bool {
    VerifyingKey::from_bytes(raw).is_ok_and(|key| {
        let point = key.to_edwards();
        !key.is_weak() && point.compress().as_bytes() == raw && point.is_torsion_free()
    })
}

fn check_validators(validators: &[u8], network: &Network) -> Result<(), &'static str> {
    // Externalize checks duplicate nodes, nesting depth and the nonzero
    // threshold at each level. Also reject invalid Ed25519 points at enrollment.
    let trust = TrustSet::from_toml(std::str::from_utf8(validators).map_err(|_| "BAD_VALIDATORS")?)
        .map_err(|_| "BAD_VALIDATORS")?;
    if trust.network().id() != network.id() {
        return Err("NETWORK_MISMATCH");
    }
    let quorum = trust.quorum();
    for org in std::iter::once(quorum).chain(quorum.inner_sets.iter()) {
        for node in org.validators.iter() {
            let stellar_xdr::PublicKey::PublicKeyTypeEd25519(key) = &node.0;
            if !valid_key(&key.0) {
                return Err("BAD_VALIDATORS");
            }
        }
    }
    Ok(())
}

/// Preserve strict object and duplicate-key validation while allowing policy/2
/// snapshots to omit the optional display roster.
pub fn decode(raw: &[u8]) -> Result<Policy, &'static str> {
    stemproof_package::limits::json(
        raw,
        stemproof_package::limits::RECORD,
        stemproof_package::limits::RECORD,
    )
    .map_err(|_| "BAD_POLICY")?;
    let p: Policy = serde_json::from_slice(raw).map_err(|_| "BAD_POLICY")?;
    let mut value: serde_json::Value = serde_json::from_slice(raw).map_err(|_| "BAD_POLICY")?;
    value
        .as_object_mut()
        .ok_or("BAD_POLICY")?
        .entry("signers")
        .or_insert_with(|| serde_json::json!([]));
    if serde_json::to_value(&p).map_err(|_| "BAD_POLICY")? != value {
        return Err("BAD_POLICY");
    }
    Ok(p)
}
pub fn read(raw: &[u8], validators: &[u8]) -> Result<Policy, &'static str> {
    if raw.is_empty() || validators.is_empty() {
        return Err("NO_POLICY");
    }
    if raw.len() > stemproof_package::limits::RECORD
        || validators.len() > stemproof_package::limits::RECORD
    {
        return Err("LIMIT");
    }
    let p = decode(raw)?;
    if p.validator_file_sha256.0 != <[u8; 32]>::from(Sha256::digest(validators)) {
        return Err("VALIDATOR_MISMATCH");
    }
    check_validators(validators, &p.network())?;
    validate_roster(p)
}

/// Check a roster for signing or journal import. Settlement still requires read().
pub fn validate_roster(p: Policy) -> Result<Policy, &'static str> {
    if p.schema != "stemproof/policy/2"
        || p.protocol != 30
        || p.issued_at.0 > crate::brief::MAX_UTC_SECOND
        || p.checkout.0 == [0; 32]
        || p.deployment_wasm_hash.0 == [0; 32]
        || p.first_ledger == 0
        || p.first_ledger > p.last_ledger
        || !matches!(
            p.network_passphrase.as_str(),
            Network::PUBLIC | Network::TESTNET
        )
        || p.epoch.is_empty()
        || p.epoch.len() > 64
        || p.epoch
            .bytes()
            .any(|b| !b.is_ascii_alphanumeric() && b != b'-' && b != b'_')
    {
        return Err("BAD_POLICY");
    }
    let pre = HashIdPreimage::ContractId(HashIdPreimageContractId {
        network_id: stellar_xdr::Hash(p.network().id()),
        contract_id_preimage: ContractIdPreimage::Asset(Asset::Native),
    });
    if p.native_sac.0
        != <[u8; 32]>::from(Sha256::digest(
            pre.to_xdr(Limits::none()).map_err(|_| "BAD_POLICY")?,
        ))
    {
        return Err("WRONG_ASSET");
    }
    if !p.zk_verifying_keys.is_empty()
        && (p.network_passphrase != Network::TESTNET
            || (p.checkout.encoded() != crate::zk::CHECKOUT
                && p.checkout.encoded() != crate::confidential::UNIFIED_CHECKOUT)
            || p.zk_verifying_keys.len() != 1
            || p.zk_verifying_keys[0].0[..] != Sha256::digest(crate::zk::VK)[..])
    {
        return Err("ZK_VK_UNTRUSTED");
    }
    if !p.allowed_assets.is_empty()
        && (p.network_passphrase != Network::TESTNET
            || p.allowed_assets.len() > 2
            || p.allowed_assets.iter().enumerate().any(|(i, a)| {
                p.allowed_assets[..i].contains(a)
                    || (*a != p.native_sac
                        && a.encoded()
                            != "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA")
            }))
    {
        return Err("ASSET_NOT_ALLOWED");
    }
    for (i, s) in p.signers.iter().enumerate() {
        if s.display_label.trim().is_empty()
            || s.display_label.chars().count() > 120
            || s.display_label.chars().any(char::is_control)
            || !valid_key(&s.public_key.0)
            || (s.role == Role::Musician) != s.payout.is_some()
            || p.signers[..i].iter().any(|a| {
                (a.role == s.role && a.participant_id == s.participant_id)
                    || (a.public_key == s.public_key && a.participant_id != s.participant_id)
                    || (a.payout.is_some() && a.payout == s.payout)
            })
        {
            return Err("BAD_ROSTER");
        }
    }
    Ok(p)
}
// Import only explicit, separately reviewed files. A package, purchase,
// policy or studio quote is not an enrollment input.
#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Deployment {
    schema: String,
    policy_id: Hash,
    issued_at: Decimal,
    network_passphrase: String,
    epoch: String,
    first_ledger: u32,
    last_ledger: u32,
    protocol: u32,
    native_sac: Address<true>,
    checkout: Address<true>,
    deployment_wasm_hash: Hash,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Roster {
    schema: String,
    signers: Vec<Signer>,
}

pub fn enroll(
    deployment: &[u8],
    roster: &[u8],
    validators: &[u8],
) -> Result<Vec<u8>, &'static str> {
    if deployment.len() > stemproof_package::limits::RECORD
        || roster.len() > stemproof_package::limits::RECORD
        || validators.len() > stemproof_package::limits::RECORD
    {
        return Err("LIMIT");
    }
    let d: Deployment = record(deployment).map_err(|_| "BAD_DEPLOYMENT")?;
    let r: Roster = record(roster).map_err(|_| "BAD_ROSTER")?;
    if d.schema != "stemproof/deployment/1"
        || d.checkout.0 == [0; 32]
        || d.deployment_wasm_hash.0 == [0; 32]
    {
        return Err("BAD_DEPLOYMENT");
    }
    if r.schema != "stemproof/roster/1" {
        return Err("BAD_ROSTER");
    }
    let p = Policy {
        schema: "stemproof/policy/2".into(),
        policy_id: d.policy_id,
        issued_at: d.issued_at,
        network_passphrase: d.network_passphrase,
        epoch: d.epoch,
        first_ledger: d.first_ledger,
        last_ledger: d.last_ledger,
        protocol: d.protocol,
        native_sac: d.native_sac,
        checkout: d.checkout,
        deployment_wasm_hash: d.deployment_wasm_hash,
        validator_file_sha256: Fixed(Sha256::digest(validators).into()),
        signers: r.signers,
        pq_policy: None,
        allowed_assets: vec![],
        smart_accounts: vec![],
        zk_verifying_keys: vec![],
    };
    let bytes = serde_json::to_vec_pretty(&p).map_err(|_| "BAD_POLICY")?;
    read(&bytes, validators)?;
    Ok(bytes)
}

impl Policy {
    pub fn network(&self) -> Network {
        Network::new(&self.network_passphrase)
    }
    pub fn delegation_policy(
        &self,
        contract_id: [u8; 32],
        delegate_pubkey: Option<[u8; 32]>,
    ) -> Option<crate::delegation::DelegationPolicy> {
        let pin = self
            .smart_accounts
            .iter()
            .find(|a| a.contract_id.0 == contract_id)?;
        let mut root_passkey = [0u8; 65];
        let root_ok = hex::decode_to_slice(&pin.root_passkey, &mut root_passkey).is_ok()
            && root_passkey[0] == 0x04;
        if let Some(dk) = delegate_pubkey {
            let del = pin.delegates.iter().find(|d| d.pubkey.0 == dk)?;
            return Some(crate::delegation::DelegationPolicy {
                active: del.active,
                expires_at: del.expires_at.0,
                max_per_order: i128::from(del.max_per_order.0),
                spent: i128::from(del.spent.0),
                cap: i128::from(del.cap.0),
                root_passkey: root_ok.then_some(root_passkey),
            });
        }
        Some(crate::delegation::DelegationPolicy {
            active: true,
            expires_at: pin.expires_at.0,
            max_per_order: i128::from(pin.max_per_order.0),
            spent: i128::from(pin.spent.0),
            cap: i128::from(pin.cap.0),
            root_passkey: root_ok.then_some(root_passkey),
        })
    }
    pub fn check<I: stemproof_package::grant::OrderItems>(
        &self,
        p: &Purchase<I>,
        epoch: &str,
        ledger: u32,
        protocol: u32,
    ) -> Result<(), &'static str> {
        if self.epoch != epoch
            || self.network().id() != p.network_id.0
            || self.checkout != p.checkout
            || self.native_sac != p.native_sac
            || protocol != self.protocol
        {
            return Err("POLICY_MISMATCH");
        }
        if let Some(asset) = p.asset {
            if !self.allowed_assets.contains(&asset) {
                return Err("ASSET_NOT_ALLOWED");
            }
        } else if !self.allowed_assets.is_empty() {
            return Err("ASSET_MISMATCH");
        }
        if !(self.first_ledger..=self.last_ledger).contains(&ledger) {
            return Err("NO_COVERAGE");
        }
        Ok(())
    }
}
