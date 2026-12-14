use crate::{Options, SMALL, read};
use serde_json::{Value, json};
use std::io::Write;
use stemproof_verification::policy;

pub fn run(action: &str, opts: &Options) -> Result<Value, &'static str> {
    let arg = |name: &str| opts.get(name).ok_or("USAGE");
    let validators = read(arg("--validators")?, SMALL)?;
    let bytes = match action {
        "check" if opts.len() == 2 => read(arg("--policy")?, SMALL)?,
        "enroll" if opts.len() == 4 => policy::enroll(
            &read(arg("--deployment")?, SMALL)?,
            &read(arg("--roster")?, SMALL)?,
            &validators,
        )?,
        _ => return Err("USAGE"),
    };
    let p = policy::read(&bytes, &validators)?;
    if action == "enroll" {
        // Never truncate an older trust snapshot, even through a link.
        std::fs::File::create_new(arg("--out")?)
            .and_then(|mut f| f.write_all(&bytes))
            .map_err(|_| "IO")?;
    }
    Ok(
        json!({"valid":true,"policyId":p.policy_id,"epoch":p.epoch,"issuedAt":p.issued_at,
    "firstLedger":p.first_ledger,"lastLedger":p.last_ledger,
    "validatorFileSha256":p.validator_file_sha256,"signerCount":p.signers.len()}),
    )
}
