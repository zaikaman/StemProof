#![forbid(unsafe_code)]
mod brief;
mod fixtures;
mod media;
mod policy;
mod proof;
mod verify;

use serde_json::json;
use std::{collections::BTreeMap, io::Read, process::ExitCode};

const SMALL: u64 = stemproof_package::limits::RECORD as u64;
type Options = BTreeMap<String, String>;

const HELP: &str = "Usage:
  stemproof verify-compliance RECEIPT.stpf --brief COMMITMENT.txt --policy FILE --validators FILE
  stemproof verify-confidential RECEIPT.conf --policy FILE --validators FILE [--view-key AUDITOR.spview]
  stemproof decision RECEIPT.json [--keys trusted.json] [--audio preview.wav]
  stemproof verify-arrangement MASTER.wav --backup FILE.stpf --brief FILE --policy FILE --validators FILE
  stemproof ingest INPUT --out OUTPUT.wav [--mono] [--json]
  stemproof embed AUDIO.(wav|flac) --backup FILE.stpf --out OUTPUT.(wav|flac)
  stemproof rendition create --backup FILE.stpf --file DELIVERY --out OUT.json
    [--master MASTER.wav] [--transform auto|lossless|lossy|gain|trim] [--gain-mb INT]
    [--signing-key-file FILE | --signature HEX | --unsigned]
  stemproof arrange RECIPE.bin --sources SOURCES.bin --out MASTER.wav
  stemproof verify AUDIO.(wav|flac|mp3|ogg|m4a|aac) [--backup FILE.stpf] [--evidence-dir DIR]
    [--rendition FILE.json] [--brief brief.json] [--policy policy.json --validators validators.toml] [--json]
  stemproof brief create --campaign HEX --recipient HEX --label TEXT --use-code 1 --use-at UTC_SECONDS --out FILE
  stemproof brief check --brief FILE
  stemproof policy enroll --deployment FILE --roster FILE --validators FILE --out FILE
  stemproof policy check --policy FILE --validators FILE
  stemproof proof ORDER --proof FILE --policy FILE --validators FILE [--epoch NAME]
  stemproof order APPROVAL
  stemproof render RECIPE_HEX DRUMS BASS KEYS OUT
  stemproof package MANIFEST --brief FILE --policy FILE --validators FILE --proof FILE --drums FILE --bass FILE --keys FILE --out FILE

Use independently obtained brief, policy and validator files. Missing evidence cannot pass.
Exit codes: 0 pass, 1 contradiction or malformed data, 2 incomplete, 3 usage or I/O.";

fn bounded(path: &str, max: u64) -> Result<Vec<u8>, &'static str> {
    let mut data = Vec::new();
    std::fs::File::open(path)
        .map_err(|_| "IO")?
        .take(max + 1)
        .read_to_end(&mut data)
        .map_err(|_| "IO")?;
    Ok(data)
}

fn read(path: &str, max: u64) -> Result<Vec<u8>, &'static str> {
    let data = bounded(path, max)?;
    if data.len() as u64 > max {
        return Err("LIMIT");
    }
    Ok(data)
}

fn options(command: &str, mut args: impl Iterator<Item = String>) -> Result<Options, &'static str> {
    let allowed: &[&str] = match command {
        "verify-compliance" => &["--brief", "--policy", "--validators"],
        "verify-confidential" => &["--view-key", "--policy", "--validators"],
        "decision" => &["--keys", "--audio"],
        "arrange" => &["--sources", "--out"],
        "verify" | "verify-arrangement" => &[
            "--brief",
            "--backup",
            "--evidence-dir",
            "--rendition",
            "--policy",
            "--validators",
        ],
        "ingest" => &["--out", "--mono"],
        "embed" => &["--backup", "--out"],
        "rendition" => &[
            "--backup",
            "--file",
            "--master",
            "--out",
            "--transform",
            "--gain-mb",
            "--bitrate-kbps",
            "--sample-rate",
            "--channels",
            "--frames",
            "--signing-key-file",
            "--signature",
            "--unsigned",
        ],
        "brief" => &[
            "--brief",
            "--campaign",
            "--recipient",
            "--label",
            "--use-code",
            "--use-at",
            "--out",
        ],
        "policy" => &[
            "--deployment",
            "--roster",
            "--validators",
            "--out",
            "--policy",
        ],
        "proof" => &["--proof", "--policy", "--validators", "--epoch"],
        "package" => &[
            "--policy",
            "--validators",
            "--brief",
            "--proof",
            "--out",
            "--drums",
            "--bass",
            "--keys",
        ],
        _ => return Err("USAGE"),
    };
    let mut opts = Options::new();
    while let Some(k) = args.next() {
        let value = if matches!(k.as_str(), "--json" | "--mono" | "--unsigned") {
            if k != "--json" && !allowed.contains(&k.as_str()) {
                return Err("USAGE");
            }
            String::new()
        } else {
            if !allowed.contains(&k.as_str()) {
                return Err("USAGE");
            }
            args.next()
                .filter(|v| !v.starts_with("--") && !v.is_empty())
                .ok_or("USAGE")?
        };
        if opts.insert(k, value).is_some() {
            return Err("USAGE");
        }
    }
    Ok(opts)
}

fn run() -> Result<u8, &'static str> {
    let mut args = std::env::args_os()
        .skip(1)
        .map(|arg| arg.into_string().map_err(|_| "USAGE"))
        .collect::<Result<Vec<_>, _>>()?
        .into_iter();
    let cmd = args.next().ok_or("USAGE")?;
    if cmd == "--help" || cmd == "-h" {
        println!("{HELP}");
        return Ok(0);
    }
    let path = args.next().ok_or("USAGE")?;
    if path == "--help" {
        println!("{HELP}");
        return Ok(0);
    }
    if path.is_empty() || path.starts_with("--") {
        return Err("USAGE");
    }
    let result = match cmd.as_str() {
        "order" if args.len() == 0 => fixtures::order(&path)?,
        "render" => fixtures::render(&path, args)?,
        _ => {
            let mut opts = options(&cmd, args)?;
            let machine = opts.remove("--json").is_some();
            match cmd.as_str() {
                "brief" => brief::run(&path, &opts)?,
                "policy" => policy::run(&path, &opts)?,
                "ingest" => media::ingest(&path, &opts)?,
                "embed" => media::embed(&path, &opts)?,
                "rendition" => media::rendition(&path, &opts)?,
                "verify-arrangement" => {
                    let load = |key: &str, max: u64| read(opts.get(key).ok_or("USAGE")?, max);
                    let ledger = stemproof_verification::multitrack::verify(
                        &read(&path, stemproof_package::limits::WAV as u64)?,
                        &load(
                            "--backup",
                            stemproof_package::multitrack::MAX_SIDECAR as u64,
                        )?,
                        &load("--brief", SMALL)?,
                        &load("--policy", SMALL)?,
                        &load("--validators", SMALL)?,
                    )?;
                    json!({"verified":true,"ledger":ledger})
                }
                "arrange" => {
                    use std::io::Write;
                    use stemproof_package::multitrack::*;
                    let r = stemproof_audio::arrangement::Arrangement::parse(&read(&path, SMALL)?)?;
                    let data = read(opts.get("--sources").ok_or("USAGE")?, MAX_PACKED as u64)?;
                    let (pcm, clipped) = r.render(&unpack_sources(&data)?)?;
                    let wav = stemproof_package::riff::write(&pcm, None)?;
                    std::fs::File::create_new(opts.get("--out").ok_or("USAGE")?)
                        .and_then(|mut f| f.write_all(&wav))
                        .map_err(|_| "IO")?;
                    json!({"frames":r.frames,"clipped":clipped})
                }
                "decision" => {
                    let keys = opts
                        .get("--keys")
                        .map(|p| read(p, SMALL))
                        .transpose()?
                        .unwrap_or_default();
                    let audio = opts
                        .get("--audio")
                        .map(|p| read(p, stemproof_package::limits::WAV as u64))
                        .transpose()?;
                    let result = stemproof_verification::approval::check(
                        &read(&path, SMALL)?,
                        &keys,
                        audio.as_deref(),
                    )?;
                    println!("{result}");
                    return Ok(match result["overall"].as_str() {
                        Some("pass") => 0,
                        Some("fail") => 1,
                        _ => 2,
                    });
                }
                "verify-compliance" => return verify::compliance(&path, &opts),
                "verify-confidential" => return verify::confidential(&path, &opts),
                "verify" => return verify::run(&path, &opts, machine),
                "proof" => proof::run(&path, &opts)?,
                "package" => {
                    let (report, code) = fixtures::package(&path, &opts)?;
                    println!("{report}");
                    return Ok(code);
                }
                _ => return Err("USAGE"),
            }
        }
    };
    println!("{result}");
    Ok(0)
}

fn main() -> ExitCode {
    let code = match run() {
        Ok(code) => code,
        Err("USAGE") => {
            eprintln!("{HELP}");
            3
        }
        Err("IO") => {
            eprintln!("IO: check file paths, permissions and whether the output already exists.");
            3
        }
        Err(e) => {
            println!("{}", json!({"error":e}));
            match e {
                "NO_POLICY" | "NO_COVERAGE" | "PROOF_INCOMPLETE" | "UNSUPPORTED_VERSION" => 2,
                _ => 1,
            }
        }
    };
    ExitCode::from(code)
}
