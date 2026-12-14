#![forbid(unsafe_code)]
mod fixtures;
mod proof;
use serde_json::{Value, json};
use std::{collections::BTreeMap, io::Read, process::ExitCode};
use stemproof_package::{evidence::Evidence, grant, manifest::Manifest, riff, signatures};
use stemproof_verification::{
    campaign::{Brief, scope},
    policy::{self, Role},
    reproduce::{AudioError, reproduce},
};
const SMALL: u64 = 131072;
type Options = BTreeMap<String, String>;
fn read(path: &str, max: u64) -> Result<Vec<u8>, &'static str> {
    let mut data = Vec::new();
    std::fs::File::open(path)
        .map_err(|_| "IO")?
        .take(max + 1)
        .read_to_end(&mut data)
        .map_err(|_| "IO")?;
    if data.len() as u64 > max {
        return Err("LIMIT");
    }
    Ok(data)
}
fn recognition(m: &Manifest, t: &proof::Trust) -> Result<(), &'static str> {
    let p = policy::read(&t.policy, &t.validators)?;
    let mut unknown = false;
    for x in &m.purchase.items {
        match p
            .signers
            .iter()
            .find(|s| s.role == Role::Musician && s.public_key == x.musician)
        {
            Some(s) if s.payout != Some(x.payee) => return Err("PAYOUT_MISMATCH"),
            None => unknown = true,
            _ => (),
        }
    }
    if unknown
        || !p
            .signers
            .iter()
            .any(|s| s.role == Role::Editor && s.public_key == m.edition.editor)
    {
        return Err("UNKNOWN_SIGNER");
    }
    Ok(())
}
fn unknown(code: &str) -> bool {
    matches!(
        code,
        "UNKNOWN_SIGNER"
            | "NO_BRIEF"
            | "NO_POLICY"
            | "NO_COVERAGE"
            | "PROOF_INCOMPLETE"
            | "REVIEW_TERMS"
            | "EVIDENCE_MISSING"
            | "UNSUPPORTED_VERSION"
            | "UNVERIFIED_GRANTS"
    )
}
fn review(pcm: &[u8], e: &Evidence, opts: &Options) -> Result<(Value, u8), &'static str> {
    let m = Manifest::decode(e.manifest)?;
    let trust = proof::Trust::load(opts)?;
    let brief = opts.get("--brief").map(|s| read(s, SMALL)).transpose()?;
    let audio = match reproduce(&m, e.sources, pcm) {
        Ok(()) => "PASS".to_owned(),
        Err(AudioError::Source(i)) => format!("SOURCE_MISMATCH:{i}"),
        Err(AudioError::Sample(i, c)) => format!("PCM_MISMATCH:{i}:{c}"),
        Err(AudioError::Recipe) => "BAD_RECIPE".into(),
        Err(AudioError::Master) => "MASTER_MISMATCH".into(),
    };
    let consent = grant::validate(&m.purchase, &m.private_terms)
        .and_then(|_| signatures::verify_consents(&m.purchase).map_err(|_| "BAD_CONSENT"))
        .err()
        .unwrap_or("PASS");
    let edition = m.edition.verify(&m.purchase).err().unwrap_or("PASS");
    let scope = if consent != "PASS" || edition != "PASS" {
        "UNVERIFIED_GRANTS"
    } else {
        brief
            .as_deref()
            .map(Brief::decode)
            .transpose()
            .and_then(|b| scope(&m, b.as_ref(), e.sources.map(|s| (s.len() / 2) as u32)))
            .err()
            .unwrap_or("PASS")
    };
    let recognition = recognition(&m, &trust).err().unwrap_or("PASS");
    let audit = trust.audit(&m.purchase, m.edition.transaction_hash, e.proof);
    let settlement = audit.as_ref().err().copied().unwrap_or("PASS");
    let checks = [
        audio.as_str(),
        consent,
        edition,
        scope,
        recognition,
        settlement,
    ];
    let code = if checks.iter().any(|s| *s != "PASS" && !unknown(s)) {
        1
    } else if checks.iter().any(|s| unknown(s)) {
        2
    } else {
        0
    };
    Ok((
        json!({"audio":audio,"consent":consent,"edition":edition,"scope":scope,"recognition":recognition,"settlement":settlement,"audit":audit.ok()}),
        code,
    ))
}
fn run() -> Result<(Value, u8), &'static str> {
    let mut args = std::env::args().skip(1);
    let cmd = args.next().ok_or("USAGE")?;
    let path = args.next().ok_or("USAGE")?;
    if cmd == "order" && args.len() == 0 {
        return fixtures::order(&path).map(|v| (v, 0));
    }
    if cmd == "render" {
        return fixtures::render(&path, args).map(|v| (v, 0));
    }
    if !matches!(cmd.as_str(), "verify" | "proof" | "package") {
        return Err("USAGE");
    }
    let mut opts = Options::new();
    while let Some(k) = args.next() {
        if k == "--json" {
            continue;
        }
        if !(matches!(k.as_str(), "--validators" | "--policy" | "--epoch")
            || match cmd.as_str() {
                "proof" => k == "--proof",
                "verify" => k == "--brief",
                _ => matches!(
                    k.as_str(),
                    "--brief" | "--proof" | "--out" | "--drums" | "--bass" | "--keys"
                ),
            })
        {
            return Err("USAGE");
        }
        if opts.insert(k, args.next().ok_or("USAGE")?).is_some() {
            return Err("USAGE");
        }
    }
    if cmd == "proof" {
        return proof::run(&path, &opts).map(|v| (v, 0));
    }
    if cmd == "package" {
        return fixtures::package(&path, &opts);
    }
    let wav = read(&path, 40 << 20)?;
    let (pcm, e) = riff::read(&wav)?;
    review(pcm, &Evidence::parse(e.ok_or("EVIDENCE_MISSING")?)?, &opts)
}
fn main() -> ExitCode {
    let (result, code) = run().unwrap_or_else(|e| {
        (
            json!({"error":e}),
            match e {
                "IO" | "USAGE" => 3,
                _ if unknown(e) => 2,
                _ => 1,
            },
        )
    });
    println!("{result}");
    ExitCode::from(code)
}
