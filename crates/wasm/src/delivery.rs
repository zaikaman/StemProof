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
            .any(|n| n > stemproof_package::limits::RECORD)
            || proof.len() > stemproof_package::limits::PROOF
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

// The review service authenticates the licensed file before extracting audio.
#[wasm_bindgen(js_name = listeningWav)]
pub fn listening_wav(wav: &[u8]) -> Result<Vec<u8>, BindingError> {
    let (pcm, _) = stemproof_package::riff::read(wav)?;
    Ok(stemproof_package::listening::write(pcm)?)
}

// Offsets are for the original JS buffers. Structural selection must agree
// with review, including embedded evidence taking precedence over a sidecar.
#[wasm_bindgen(js_name = packageRanges)]
pub fn package_ranges(wav: &[u8], backup: &[u8]) -> Result<String, BindingError> {
    let (pcm, embedded) = stemproof_package::riff::read(wav)?;
    let sidecar = (!backup.is_empty()).then_some(backup);
    let selected = stemproof_verification::backup::select(embedded, sidecar)?;
    let data = if embedded.is_some() { wav } else { backup };
    let range = |buffer: &[u8], field: &[u8]| {
        let start = field.as_ptr() as usize - buffer.as_ptr() as usize;
        [start, start + field.len()]
    };
    let evidence = selected.evidence;
    Ok(json!({
        "pcm": range(wav, pcm),
        "sidecar": embedded.is_none(),
        "sources": evidence.sources.map(|s| range(data, s)),
        "proof": range(data, evidence.proof)
    })
    .to_string())
}
