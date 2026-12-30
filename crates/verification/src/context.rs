use crate::{brief::Brief, policy::Policy, settlement::Settlement};
use serde::Serialize;
use sha2::{Digest, Sha256};
use stemproof_package::{digest, manifest::Manifest, scalars::*};
#[derive(Debug, Serialize)]
pub struct Transfer {
    pub payee: Payee,
    pub stroops: Decimal,
    #[serde(rename = "payeeMuxId", skip_serializing_if = "Option::is_none")]
    pub payee_mux_id: Option<Decimal>,
}
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Context {
    pub campaign_id: Option<Hash>,
    pub recipient_id: Option<Hash>,
    pub use_code: Option<u8>,
    pub use_at: Option<Decimal>,
    pub policy_id: Option<Hash>,
    pub policy_hash: Option<String>,
    pub policy_date: Option<Decimal>,
    pub edition_digest: Option<Hash>,
    pub master_digest: Option<String>,
    pub order_digest: Option<Hash>,
    pub tx_hash: Option<Hash>,
    pub network_id: Option<Hash>,
    pub ledger: Option<u32>,
    pub purchased_at: Option<Decimal>,
    pub transfers: Option<Vec<Transfer>>,
    pub backup_used: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset: Option<Address<true>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub asset_symbol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub payee_mux_ids: Option<Vec<Option<Decimal>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pq_algorithm: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pq_key_ids: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub smart_account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delegate_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rendition_digest: Option<Hash>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rendition_transform: Option<String>,
}
impl Context {
    pub fn external(brief: Option<&Brief>, policy: Option<&Policy>, raw: &[u8]) -> Self {
        Self {
            campaign_id: brief.map(|b| b.campaign_id),
            recipient_id: brief.map(|b| b.recipient_id),
            use_code: brief.map(|b| b.use_code),
            use_at: brief.map(|b| b.use_at),
            policy_id: policy.map(|p| p.policy_id),
            policy_hash: (raw.len() <= stemproof_package::limits::RECORD
                && !raw.trim_ascii().is_empty())
            .then(|| hex::encode(Sha256::digest(raw))),
            policy_date: policy.map(|p| p.issued_at),
            ..Self::default()
        }
    }
    pub fn bind(&mut self, m: &Manifest, settled: Option<&Settlement>) {
        self.edition_digest = Some(m.edition.digest(&m.purchase));
        self.order_digest = Some(digest::order(&m.purchase));
        // Only a certified invocation contributes financial facts. Claims remain on the manifest.
        if let Some(s) = settled {
            self.tx_hash = Some(s.tx);
            self.network_id = Some(m.purchase.network_id);
            self.ledger = Some(s.ledger);
            self.purchased_at = Some(Decimal(s.purchased_at));
            self.smart_account = s.smart_account.clone();
            self.delegate_id = s.delegate_id.clone();
            self.transfers = Some(
                s.transfers
                    .map(|(payee, n)| Transfer {
                        payee,
                        stroops: Decimal(n),
                        payee_mux_id: None,
                    })
                    .into(),
            );
        }
    }
}
