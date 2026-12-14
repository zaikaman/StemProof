use crate::{Options, SMALL, read};
use serde_json::{Value, json};
use std::io::Write;
use stemproof_verification::brief::Brief;

pub fn run(action: &str, opts: &Options) -> Result<Value, &'static str> {
    let arg = |name: &str| opts.get(name).ok_or("USAGE");
    let raw = match action {
        "check" if opts.len() == 1 => read(arg("--brief")?, SMALL)?,
        "create" if opts.len() == 6 => {
            let use_code = arg("--use-code")?;
            if use_code != "1" {
                return Err("BAD_BRIEF");
            }
            serde_json::to_vec_pretty(&json!({
                "schema":"stemproof/brief/1",
                "campaignId":arg("--campaign")?,
                "recipientId":arg("--recipient")?,
                "useCode":1,
                "useAt":arg("--use-at")?,
                "label":arg("--label")?,
            }))
            .map_err(|_| "BAD_BRIEF")?
        }
        _ => return Err("USAGE"),
    };
    let b = Brief::decode(&raw)?;
    if action == "create" {
        std::fs::File::create_new(arg("--out")?)
            .and_then(|mut f| f.write_all(&raw))
            .map_err(|_| "IO")?;
    }
    Ok(
        json!({"valid":true,"campaignId":b.campaign_id,"recipientId":b.recipient_id,"useAt":b.use_at,"useCode":b.use_code}),
    )
}
