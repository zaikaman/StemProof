use crate::{Options, SMALL, read, verify};
use serde_json::{Value, json};
use stemproof_audio::{pcm::stereo, recipe::Recipe, render};
use stemproof_package::wav::source;
use stemproof_package::{evidence::Evidence, grant, manifest::Manifest, riff, signatures};
fn load(paths: [&str; 3]) -> Result<[Vec<u8>; 3], &'static str> {
    let [a, b, c] = paths.map(|s| read(s, 40 << 20).and_then(|w| Ok(source(&w)?.bytes().to_vec())));
    Ok([a?, b?, c?])
}
fn save(path: &str, data: &[u8]) -> Result<(), &'static str> {
    use std::io::Write;
    std::fs::File::create_new(path)
        .and_then(|mut f| f.write_all(data))
        .map_err(|_| "IO")
}
pub fn render(recipe: &str, args: impl Iterator<Item = String>) -> Result<Value, &'static str> {
    let paths = args.collect::<Vec<_>>();
    let [a, b, c, out] = paths.as_slice() else {
        return Err("USAGE");
    };
    let sources = load([a, b, c])?;
    let r = Recipe::parse(&hex::decode(recipe).map_err(|_| "BAD_RECIPE")?)?;
    let pcm = render::render(
        sources
            .each_ref()
            .map(|s| stemproof_audio::pcm::mono(s, 48000, 1).unwrap()),
        &r,
    )?;
    save(out, &riff::write(&pcm, None)?)?;
    Ok(json!({"masterDigest":hex::encode(stereo(&pcm)?.digest())}))
}
pub fn package(path: &str, opts: &Options) -> Result<(String, u8), &'static str> {
    let get = |k: &str| opts.get(k).map(String::as_str).ok_or("USAGE");
    let manifest = read(path, SMALL)?;
    let m = Manifest::decode(&manifest)?;
    let sources = load([get("--drums")?, get("--bass")?, get("--keys")?])?;
    let proof = read(get("--proof")?, 20 << 20)?;
    let e = Evidence {
        manifest: &manifest,
        sources: sources.each_ref().map(Vec::as_slice),
        proof: &proof,
    };
    let pcm = render::render(
        e.sources
            .map(|s| stemproof_audio::pcm::mono(s, 48000, 1).unwrap()),
        &Recipe::parse(&m.edition.recipe.0)?,
    )?;
    let wav = riff::write(&pcm, Some(&e.encode()?))?;
    let report = verify::evaluate(&wav, opts)?;
    if report.1 == 0 {
        save(get("--out")?, &wav)?
    }
    Ok((verify::encode(&report.0)?, report.1))
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Approval {
    purchase: grant::Purchase,
    private_terms: [grant::Terms; 3],
    quotes: [stemproof_package::scalars::Fixed<64>; 3],
}
pub fn order(path: &str) -> Result<Value, &'static str> {
    use stellar_xdr::{Limits, Operation, OperationBody, WriteXdr};
    use stemproof_package::digest;
    let approved: Approval =
        stemproof_package::scalars::record(&read(path, SMALL)?).map_err(|_| "BAD_ORDER")?;
    let p = &approved.purchase;
    grant::validate(p, &approved.private_terms)?;
    for (x, q) in p.items.iter().zip(approved.quotes) {
        signatures::verify_musician(x, digest::quote(p, x), q, true).map_err(|_| "BAD_QUOTE")?;
    }
    signatures::verify_consents(p).map_err(|_| "BAD_CONSENT")?;
    let operation = Operation {
        source_account: None,
        body: OperationBody::InvokeHostFunction(stemproof_verification::envelope::invocation(p)),
    };
    Ok(
        json!({"digest":digest::order(p),"purchase":p,"operation":operation.to_xdr_base64(Limits::none()).map_err(|_|"BAD_OPERATION")?}),
    )
}
