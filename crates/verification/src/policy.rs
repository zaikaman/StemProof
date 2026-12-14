use externalize_core::Network;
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
    pub payout: Option<Address<false>>,
}
#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Policy {
    schema: String,
    pub policy_id: Hash,
    pub issued_at: Decimal,
    network_passphrase: String,
    pub epoch: String,
    first_ledger: u32,
    last_ledger: u32,
    protocol: u32,
    native_sac: Address<true>,
    checkout: Address<true>,
    pub deployment_wasm_hash: Hash,
    validator_file_sha256: Hash,
    pub signers: Vec<Signer>,
}
pub fn read(raw: &[u8], validators: &[u8]) -> Result<Policy, &'static str> {
    if raw.is_empty() || validators.is_empty() {
        return Err("NO_POLICY");
    }
    if raw.len() > 131072 || validators.len() > 131072 {
        return Err("LIMIT");
    }
    let p: Policy = stemproof_package::scalars::record(raw).map_err(|_| "BAD_POLICY")?;
    if p.validator_file_sha256.0 != <[u8; 32]>::from(Sha256::digest(validators)) {
        return Err("VALIDATOR_MISMATCH");
    }
    if p.schema != "stemproof/policy/1"
        || p.protocol != 30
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
    for (i, s) in p.signers.iter().enumerate() {
        if s.display_label.trim().is_empty()
            || s.display_label.chars().count() > 120
            || s.display_label.chars().any(char::is_control)
            || (s.role == Role::Musician) != s.payout.is_some()
            || p.signers[..i].iter().any(|a| {
                a.role == s.role
                    && (a.participant_id == s.participant_id || a.public_key == s.public_key)
            })
        {
            return Err("BAD_ROSTER");
        }
    }
    Ok(p)
}
impl Policy {
    pub fn network(&self) -> Network {
        Network::new(&self.network_passphrase)
    }
    pub fn check(
        &self,
        p: &Purchase,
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
        if !(self.first_ledger..=self.last_ledger).contains(&ledger) {
            return Err("NO_COVERAGE");
        }
        Ok(())
    }
}
