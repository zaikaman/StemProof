use stemproof_package::{evidence::Evidence, manifest::Manifest};
pub struct Selected<'a> {
    pub evidence: Evidence<'a>,
    pub trailer: &'a [u8],
    pub manifest: Manifest,
    pub code: &'static str,
}

pub fn select<'a>(
    embedded: Option<&'a [u8]>,
    backup: Option<&'a [u8]>,
) -> Result<Selected<'a>, &'static str> {
    let raw = embedded.or(backup).ok_or("EVIDENCE_MISSING")?;
    if raw.len() > stemproof_package::limits::EVIDENCE
        || backup.is_some_and(|b| b.len() > stemproof_package::limits::EVIDENCE)
    {
        return Err("LIMIT");
    }
    // Never try a fallback after a structural error in the embedded payload.
    if raw.starts_with(b"STPF") && raw.len() >= 6 && raw[4..6] != [1, 0] {
        return Err("UNSUPPORTED_VERSION");
    }
    let (evidence, trailer) = Evidence::parse_with_trailer(raw)?;
    if !trailer.is_empty() && !trailer.starts_with(b"PQKG") && !trailer.starts_with(b"PQSG") {
        return Err("TRAILING_DATA");
    }
    let manifest = Manifest::decode(evidence.manifest).map_err(|err| {
        if err == "RECIPE_VERSION"
            || err == "BAD_MANIFEST"
                && serde_json::from_slice::<serde_json::Value>(evidence.manifest)
                    .ok()
                    .and_then(|v| {
                        v["schema"].as_str().map(|s| {
                            s.starts_with("stemproof/manifest/") && s != "stemproof/manifest/2"
                        })
                    })
                    == Some(true)
        {
            "UNSUPPORTED_VERSION"
        } else {
            err
        }
    })?;
    let code = match (embedded, backup) {
        (Some(x), Some(y)) if x != y => return Err("BACKUP_CONFLICT"),
        (Some(_), Some(_)) => "BACKUP_MATCH",
        (None, Some(_)) => "BACKUP_USED",
        _ => "EMBEDDED",
    };
    Ok(Selected {
        evidence,
        trailer,
        manifest,
        code,
    })
}
