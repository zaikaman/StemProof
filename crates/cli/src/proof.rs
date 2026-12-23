use crate::{Options, SMALL, read};
use serde_json::{Value, json};
use stemproof_package::{grant::Purchase, scalars::Hash};
use stemproof_verification::settlement;
#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Order {
    purchase: Purchase,
    transaction_hash: Hash,
}
pub struct Trust {
    pub policy: Vec<u8>,
    pub validators: Vec<u8>,
    pub epoch: String,
}
impl Trust {
    pub fn load(opts: &Options) -> Result<Self, &'static str> {
        let load = |k: &str| {
            opts.get(k)
                .map(|s| read(s, SMALL))
                .transpose()
                .map(Option::unwrap_or_default)
        };
        let policy = load("--policy")?;
        let validators = load("--validators")?;
        let epoch = match opts.get("--epoch") {
            Some(epoch) => epoch.clone(),
            None => stemproof_verification::policy::read(&policy, &validators)?.epoch,
        };
        Ok(Self {
            policy,
            validators,
            epoch,
        })
    }
    pub fn audit(&self, p: &Purchase, tx: Hash, b: &[u8]) -> Result<Value, &'static str> {
        let result = settlement::verify(p, tx, b, &self.policy, &self.validators, &self.epoch)?;
        Ok(
            json!({"ledger":result.ledger,"purchasedAt":result.purchased_at.to_string(),"transactionHash":tx,
 "transfers":result.transfers.map(|(to,n)|json!({"payee":to,"stroops":n.to_string()}))}),
        )
    }
}
pub fn run(path: &str, opts: &Options) -> Result<Value, &'static str> {
    let order: Order =
        stemproof_package::scalars::record(&read(path, SMALL)?).map_err(|_| "BAD_ORDER")?;
    let b = read(
        opts.get("--proof").ok_or("USAGE")?,
        stemproof_package::limits::PROOF as u64,
    )?;
    Trust::load(opts)?.audit(&order.purchase, order.transaction_hash, &b)
}
