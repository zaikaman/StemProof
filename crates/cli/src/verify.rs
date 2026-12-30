use crate::{Options, SMALL, bounded};
use std::io::{self, Write};
use stemproof_verification::{
    findings::{Status, Target},
    review::{Report, review},
};

pub fn run(path: &str, opts: &Options, machine: bool) -> Result<u8, &'static str> {
    let wav = bounded(path, stemproof_package::limits::WAV as u64)?;
    let (report, code) = evaluate(&wav, opts)?;
    if machine {
        writeln!(io::stdout().lock(), "{}", encode(&report)?).map_err(|_| "IO")?
    } else {
        write_summary(&report, io::stdout().lock()).map_err(|_| "IO")?
    }
    Ok(code)
}

pub fn evaluate(wav: &[u8], opts: &Options) -> Result<(Report, u8), &'static str> {
    let explicit_backup = opts
        .get("--backup")
        .map(|p| bounded(p, stemproof_package::multitrack::MAX_SIDECAR as u64))
        .transpose()?;
    let rendition = opts
        .get("--rendition")
        .map(|p| bounded(p, SMALL))
        .transpose()?;
    let external = |key: &str| -> Result<Vec<u8>, &'static str> {
        let Some(path) = opts.get(key) else {
            return Ok(Vec::new());
        };
        let mut data = bounded(path, SMALL)?;
        // Empty slices represent absent inputs in the shared core. An explicitly
        // supplied empty file must be treated as malformed, never as an omission.
        if data.is_empty() {
            data.push(b' ')
        }
        Ok(data)
    };
    let brief_bytes = external("--brief")?;
    let policy_bytes = external("--policy")?;
    let validators_bytes = external("--validators")?;

    let report = if let Some(rend_bytes) = rendition.as_deref() {
        let backup_bytes = explicit_backup.as_deref().ok_or("USAGE")?;
        stemproof_verification::rendition::review(
            wav,
            backup_bytes,
            rend_bytes,
            &brief_bytes,
            &policy_bytes,
            &validators_bytes,
        )
    } else if explicit_backup.is_none()
        && let Some(dir) = opts.get("--evidence-dir")
    {
        match crate::media::resolve_evidence_dir(wav, dir)? {
            crate::media::VaultLookup::Ambiguous(candidates) => {
                crate::media::ambiguous_report(wav, &candidates)
            }
            crate::media::VaultLookup::Unique(path, backup_bytes) => {
                let mut r = review(
                    wav,
                    Some(&backup_bytes),
                    &brief_bytes,
                    &policy_bytes,
                    &validators_bytes,
                );
                if let Some(name) = path.file_name().map(|n| n.to_string_lossy().into_owned())
                    && let Some(f) = r.findings.iter_mut().find(|f| {
                        f.check == stemproof_verification::findings::Check::Structure
                            && f.status == Status::Pass
                    })
                {
                    f.detail = format!(
                        "Matched by audio digest from evidence dir ({name}). Identical stripped PCM cannot identify the original purchase."
                    );
                }
                r
            }
            crate::media::VaultLookup::None => {
                review(wav, None, &brief_bytes, &policy_bytes, &validators_bytes)
            }
        }
    } else {
        review(
            wav,
            explicit_backup.as_deref(),
            &brief_bytes,
            &policy_bytes,
            &validators_bytes,
        )
    };
    let code = match report.overall {
        Status::Pass => 0,
        Status::Fail => 1,
        Status::Unknown => 2,
    };
    Ok((report, code))
}

pub fn encode(report: &Report) -> Result<String, &'static str> {
    serde_json::to_string(report).map_err(|_| "REPORT_ENCODING")
}

fn label(status: Status) -> &'static str {
    match status {
        Status::Pass => "PASS",
        Status::Fail => "FAIL",
        Status::Unknown => "UNKNOWN",
    }
}

fn write_summary(report: &Report, mut out: impl Write) -> io::Result<()> {
    writeln!(out, "Review: {}", label(report.overall))?;
    let mut previous = None;
    for f in &report.findings {
        if previous != Some(f.check) {
            writeln!(out, "\n{:?}", f.check)?;
            previous = Some(f.check);
        }
        let target = match f.target {
            Target::Package => "package".into(),
            Target::Editor => "editor".into(),
            Target::Slot(n) => format!("slot:{n}"),
        };
        let reason = f.reason.as_str();
        writeln!(out, "  {} {target} — {reason}", label(f.status))?;
        if !f.detail.is_empty() && f.detail != reason.replace('_', " ").to_lowercase() {
            writeln!(out, "    {}", f.detail)?;
        }
        if !f.expected.is_null() || !f.actual.is_null() {
            writeln!(out, "    Expected {}  Actual {}", f.expected, f.actual)?;
        }
    }
    let context = &report.context;
    if let Some(digest) = &context.master_digest {
        writeln!(out, "\nMaster digest: {digest}")?;
    }
    if let Some(hash) = &context.policy_hash {
        writeln!(out, "Policy hash: {hash}")?;
    }
    if let Some(alg) = &context.pq_algorithm {
        writeln!(out, "PQ algorithm: {alg}")?;
    }
    if let Some(ids) = &context.pq_key_ids
        && !ids.is_empty()
    {
        writeln!(out, "PQ key IDs: {}", ids.join(", "))?;
    }
    if let Some(sa) = &context.smart_account {
        writeln!(out, "Smart account: {sa}")?;
    }
    if let Some(del) = &context.delegate_id {
        writeln!(out, "Delegate ID: {del}")?;
    }
    if let (Some(rows), Some(tx), Some(ledger)) =
        (&context.transfers, context.tx_hash, context.ledger)
    {
        writeln!(out, "Transaction {} at ledger {ledger}", hex::encode(tx.0))?;
        if let (Some(symbol), Some(asset)) = (&context.asset_symbol, context.asset) {
            writeln!(out, "Settlement {symbol} ({})", asset.encoded())?;
        }
        for row in rows {
            if let Some(id) = row.payee_mux_id {
                writeln!(out, "  Treasury routing ID {}", id.0)?;
            }
            writeln!(
                out,
                "  {} {} to {}",
                row.stroops.0,
                if context.asset_symbol.as_deref() == Some("USDC") {
                    "USDC base units"
                } else {
                    "stroops"
                },
                serde_json::json!(row.payee)
            )?;
        }
    }
    writeln!(
        out,
        "\nSignatures identify keys that signed these bytes. The payment evidence covers the listed transfers under the selected trust policy. Neither establishes copyright ownership, absence of undisclosed samples, or distributor acceptance."
    )
}

pub fn confidential(path: &str, opts: &Options) -> Result<u8, &'static str> {
    let receipt = bounded(path, stemproof_package::confidential::MAX_FILE as u64)?;
    let key = opts
        .get("--view-key")
        .map(|path| bounded(path, 76))
        .transpose()?;
    let report = stemproof_verification::confidential::review(
        &receipt,
        key.as_deref(),
        &bounded(opts.get("--policy").ok_or("USAGE")?, SMALL)?,
        &bounded(opts.get("--validators").ok_or("USAGE")?, SMALL)?,
    );
    writeln!(
        io::stdout().lock(),
        "{}",
        serde_json::to_string(&report).map_err(|_| "IO")?
    )
    .map_err(|_| "IO")?;
    Ok(match report.status {
        "pass" => 0,
        "unknown" => 2,
        _ => 1,
    })
}

pub fn compliance(path: &str, opts: &Options) -> Result<u8, &'static str> {
    let receipt = bounded(path, stemproof_package::zk_table::MAX_FILE as u64)?;
    let brief = bounded(opts.get("--brief").ok_or("USAGE")?, 128)?;
    let report = stemproof_verification::zk::review(
        &receipt,
        std::str::from_utf8(&brief).unwrap_or("").trim(),
        &bounded(opts.get("--policy").ok_or("USAGE")?, SMALL)?,
        &bounded(opts.get("--validators").ok_or("USAGE")?, SMALL)?,
    );
    writeln!(
        io::stdout().lock(),
        "{}",
        serde_json::to_string(&report).map_err(|_| "IO")?
    )
    .map_err(|_| "IO")?;
    Ok(u8::from(report.status != "pass"))
}
