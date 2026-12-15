use super::*;
use stemproof_package::evidence::Evidence;
use stemproof_verification::{delivery::Inputs, permissions::Delivery};

#[wasm_bindgen]
pub struct DeliveryContext {
    brief: Vec<u8>,
    policy: Vec<u8>,
    validators: Vec<u8>,
    proof: Vec<u8>,
}
impl DeliveryContext {
    fn inputs<'a>(&'a self, manifest: &'a [u8], sources: [&'a [u8]; 3]) -> Inputs<'a> {
        Inputs {
            evidence: Evidence {
                manifest,
                sources,
                proof: &self.proof,
            },
            brief: &self.brief,
            policy: &self.policy,
            validators: &self.validators,
        }
    }
}
#[wasm_bindgen]
impl DeliveryContext {
    #[wasm_bindgen(constructor)]
    pub fn new(
        brief: Vec<u8>,
        policy: Vec<u8>,
        validators: Vec<u8>,
        proof: Vec<u8>,
    ) -> Result<Self, BindingError> {
        if [brief.len(), policy.len(), validators.len()]
            .into_iter()
            .any(|n| n > 131072)
            || proof.len() > 20 << 20
        {
            return Err("LIMIT".into());
        }
        Ok(Self {
            brief,
            policy,
            validators,
            proof,
        })
    }
    pub fn inspect(
        &self,
        manifest: &[u8],
        a: &[u8],
        b: &[u8],
        c: &[u8],
    ) -> Result<String, BindingError> {
        let decision = self.inputs(manifest, [a, b, c]).inspect()?;
        serde_json::to_string(&decision).map_err(|_| "SERIALIZATION".into())
    }
    pub fn write(
        &self,
        mode: &str,
        manifest: &[u8],
        a: &[u8],
        b: &[u8],
        c: &[u8],
    ) -> Result<Vec<u8>, BindingError> {
        let delivery = match mode {
            "listening" => Delivery::Listening,
            "private" => Delivery::Private,
            "backup" => Delivery::Backup,
            _ => return Err("INVALID_DELIVERY".into()),
        };
        Ok(self.inputs(manifest, [a, b, c]).write(delivery)?)
    }
}
