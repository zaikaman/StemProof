//! Offline hybrid Ed25519 + ML-DSA-44 verification (`CAP-87`).
//! Executes the exact same RustCrypto `ml-dsa 0.1.3` FIPS 204 verifier as the
//! Soroban Protocol 30 host with strict domain-separated contexts.

use crate::findings::{Check, Finding, Status};
use stemproof_package::{
    pq_tables::{
        CTX_EDITION, CTX_ID_EDITION, CTX_ID_PRIVATE_GRANT, CTX_ID_STANDING_GRANT, CTX_PQ_KEY_POP,
        PqKeyTable, PqManifestRef, PqSigTable, SIG_KIND_EDITION, SIG_KIND_GRANT,
    },
    scalars::Hash,
    signatures::{
        pq_pop_message, verify as verify_ed25519, verify_ml_dsa_44, wallet_pq_bind_message,
    },
};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PqPolicy {
    #[default]
    None,
    OptionalHybrid,
    RequiredHybrid,
}

pub struct GrantCheckInput {
    pub slot: usize,
    pub musician: [u8; 32],
    pub is_private: bool,
    pub pq_digest: Hash,
}

pub struct HybridCheckResult {
    pub findings: Vec<Finding>,
    pub algorithm: Option<String>,
    pub key_ids: Vec<String>,
}

pub struct HybridCheckParams<'a> {
    pub network_id: &'a [u8; 32],
    pub contract_id: &'a [u8; 32],
    pub pq_ref: Option<&'a PqManifestRef>,
    pub pqkg: Option<&'a PqKeyTable>,
    pub pqsg: Option<&'a PqSigTable>,
    pub grants: &'a [GrantCheckInput],
    pub edition_editor: [u8; 32],
    pub edition_digest: Hash,
    pub policy: PqPolicy,
}

pub fn verify_hybrid(params: HybridCheckParams<'_>) -> HybridCheckResult {
    let HybridCheckParams {
        network_id,
        contract_id,
        pq_ref,
        pqkg,
        pqsg,
        grants,
        edition_editor,
        edition_digest,
        policy,
    } = params;
    let mut findings = Vec::new();
    let mut key_ids = Vec::new();

    if pq_ref.is_none() && pqkg.is_none() && pqsg.is_none() {
        if policy == PqPolicy::RequiredHybrid {
            findings.push(
                Finding::new(Check::Signatures, None, Status::Fail, "PQ_KEY_MISSING").detail(
                    "Policy requires hybrid ML-DSA-44 signatures, but no PQ tables were supplied.",
                ),
            );
        }
        return HybridCheckResult {
            findings,
            algorithm: None,
            key_ids,
        };
    }

    let (Some(pq_ref), Some(pqkg), Some(pqsg)) = (pq_ref, pqkg, pqsg) else {
        findings.push(
            Finding::new(
                Check::Signatures,
                None,
                if policy == PqPolicy::RequiredHybrid {
                    Status::Fail
                } else {
                    Status::Unknown
                },
                "PQ_KEY_MISSING",
            )
            .detail(
                "Incomplete PQ evidence: manifest pointer, PQKG, and PQSG tables are all required.",
            ),
        );
        return HybridCheckResult {
            findings,
            algorithm: pq_ref.map(|r| r.algorithm.clone()),
            key_ids,
        };
    };

    if pq_ref.algorithm != "ML-DSA-44" {
        findings.push(
            Finding::new(Check::Signatures, None, Status::Fail, "PQ_MISMATCH")
                .values("ML-DSA-44", &pq_ref.algorithm)
                .detail("Unsupported post-quantum algorithm."),
        );
        return HybridCheckResult {
            findings,
            algorithm: Some(pq_ref.algorithm.clone()),
            key_ids,
        };
    }

    match (pqkg.digest(), pqsg.digest()) {
        (Ok(kg_hash), Ok(sg_hash))
            if kg_hash == pq_ref.pqkg_sha256 && sg_hash == pq_ref.pqsg_sha256 => {}
        _ => {
            findings.push(
                Finding::new(Check::Signatures, None, Status::Fail, "PQ_MISMATCH").detail(
                    "PQKG or PQSG binary table digest does not match the signed manifest pointer.",
                ),
            );
            return HybridCheckResult {
                findings,
                algorithm: Some(pq_ref.algorithm.clone()),
                key_ids,
            };
        }
    }

    let mut seen = std::collections::BTreeSet::new();
    if pq_ref.grant_key_ids.len() > grants.len()
        || pqsg.entries.iter().any(|entry| {
            let slot = entry.slot_or_edition as usize;
            !seen.insert((entry.kind, slot))
                || (entry.kind == SIG_KIND_GRANT && slot >= grants.len())
                || (entry.kind == SIG_KIND_EDITION && slot != 0)
        })
    {
        findings.push(Finding::error(Check::Signatures, "PQ_MISMATCH"));
        return HybridCheckResult {
            findings,
            algorithm: Some(pq_ref.algorithm.clone()),
            key_ids,
        };
    }

    // 1. Validate every PQ key entry: content hash, Ed25519 wallet binding cert, and ML-DSA-44 PoP.
    let mut key_valid = Vec::with_capacity(pqkg.entries.len());
    for entry in &pqkg.entries {
        key_ids.push(hex::encode(entry.pq_key_id));
        if entry.validate_id().is_err() {
            findings.push(
                Finding::new(Check::Signatures, None, Status::Fail, "PQ_KEY_MISMATCH")
                    .detail("PQ public key SHA-256 does not match its declared key ID."),
            );
            key_valid.push(false);
            continue;
        }
        let bind_msg =
            wallet_pq_bind_message(network_id, contract_id, &entry.owner, &entry.pq_key_id);
        let bind_ok = verify_ed25519(
            stemproof_package::scalars::Fixed(entry.owner),
            bind_msg,
            stemproof_package::scalars::Fixed(entry.wallet_binding_sig),
        )
        .is_ok();
        let pop_msg = pq_pop_message(network_id, contract_id, &entry.owner, &entry.pq_key_id);
        let pop_ok =
            verify_ml_dsa_44(&entry.pubkey, &pop_msg.0, &entry.pop_sig, CTX_PQ_KEY_POP).is_ok();
        if !bind_ok || !pop_ok {
            findings.push(
                Finding::new(Check::Signatures, None, Status::Fail, "PQ_KEY_UNBOUND").detail(
                    if !bind_ok {
                        "Wallet SEP-53 binding certificate for this ML-DSA-44 key is invalid."
                    } else {
                        "ML-DSA-44 proof-of-possession signature is invalid."
                    },
                ),
            );
            key_valid.push(false);
        } else {
            key_valid.push(true);
        }
    }

    // 2. Verify each grant's ML-DSA-44 signature.
    for g in grants {
        let Some(sig_entry) = pqsg
            .entries
            .iter()
            .find(|s| s.kind == SIG_KIND_GRANT && s.slot_or_edition as usize == g.slot)
        else {
            if policy == PqPolicy::RequiredHybrid
                || pq_ref
                    .grant_key_ids
                    .get(g.slot)
                    .and_then(|x| x.as_ref())
                    .is_some()
            {
                findings.push(
                    Finding::new(
                        Check::Signatures,
                        Some(g.slot),
                        Status::Fail,
                        "PQ_KEY_MISSING",
                    )
                    .detail("Missing ML-DSA-44 grant signature for slot."),
                );
            }
            continue;
        };
        let key_idx = sig_entry.pq_key_index as usize;
        let Some(key) = pqkg.entries.get(key_idx) else {
            findings.push(
                Finding::new(
                    Check::Signatures,
                    Some(g.slot),
                    Status::Fail,
                    "PQ_KEY_MISSING",
                )
                .detail("PQ signature references an out-of-range PQKG entry."),
            );
            continue;
        };
        if !key_valid[key_idx] || key.owner != g.musician {
            findings.push(
                Finding::new(
                    Check::Signatures,
                    Some(g.slot),
                    Status::Fail,
                    "PQ_KEY_UNBOUND",
                )
                .values(hex::encode(g.musician), hex::encode(key.owner))
                .detail("ML-DSA-44 key is not validly bound to this musician's wallet."),
            );
            continue;
        }
        if pq_ref
            .grant_key_ids
            .get(g.slot)
            .copied()
            .flatten()
            .map(|id| id.0)
            != Some(key.pq_key_id)
        {
            findings.push(Finding::new(
                Check::Signatures,
                Some(g.slot),
                Status::Fail,
                "PQ_MISMATCH",
            ));
            continue;
        }
        let expected_ctx_id = if g.is_private {
            CTX_ID_PRIVATE_GRANT
        } else {
            CTX_ID_STANDING_GRANT
        };
        if sig_entry.context_id != expected_ctx_id {
            findings.push(
                Finding::new(Check::Signatures, Some(g.slot), Status::Fail, "PQ_MISMATCH")
                    .detail("ML-DSA-44 signature used the wrong FIPS 204 context string."),
            );
            continue;
        }
        let Ok(ctx_bytes) = sig_entry.context_bytes() else {
            findings.push(
                Finding::new(Check::Signatures, Some(g.slot), Status::Fail, "PQ_MISMATCH")
                    .detail("Invalid FIPS 204 context identifier."),
            );
            continue;
        };
        match verify_ml_dsa_44(&key.pubkey, &g.pq_digest.0, &sig_entry.sig, ctx_bytes) {
            Ok(()) => findings.push(
                Finding::new(Check::Signatures, Some(g.slot), Status::Pass, "PQ_MATCH")
                    .values(
                        hex::encode(key.pq_key_id),
                        hex::encode(sig_entry.sig_sha256().0),
                    )
                    .detail("Hybrid ML-DSA-44 grant signature verified."),
            ),
            Err(code) => findings.push(
                Finding::new(Check::Signatures, Some(g.slot), Status::Fail, code)
                    .detail("ML-DSA-44 grant signature verification failed."),
            ),
        }
    }

    // 3. Verify optional (or required) edition ML-DSA-44 signature.
    if let Some(ed_sig) = pqsg.entries.iter().find(|s| s.kind == SIG_KIND_EDITION) {
        let key_idx = ed_sig.pq_key_index as usize;
        match pqkg.entries.get(key_idx) {
            None => findings.push(
                Finding::new(Check::Signatures, None, Status::Fail, "PQ_KEY_MISSING")
                    .detail("Edition PQ signature references an out-of-range PQKG entry."),
            ),
            Some(key) if !key_valid[key_idx] || key.owner != edition_editor => findings.push(
                Finding::new(Check::Signatures, None, Status::Fail, "PQ_KEY_UNBOUND")
                    .detail("Edition ML-DSA-44 key is not bound to the editor wallet."),
            ),
            Some(key)
                if pq_ref.edition_key_id.map(|id| id.0) != Some(key.pq_key_id)
                    || pq_ref
                        .edition_sig_sha256
                        .is_some_and(|h| h != ed_sig.sig_sha256())
                    || ed_sig.context_id != CTX_ID_EDITION =>
            {
                findings.push(
                    Finding::new(Check::Signatures, None, Status::Fail, "PQ_MISMATCH").detail(
                        "Edition ML-DSA-44 signature used the wrong FIPS 204 context string.",
                    ),
                )
            }
            Some(key) => {
                match verify_ml_dsa_44(&key.pubkey, &edition_digest.0, &ed_sig.sig, CTX_EDITION) {
                    Ok(()) => findings.push(
                        Finding::new(Check::Signatures, None, Status::Pass, "PQ_MATCH")
                            .values(
                                hex::encode(key.pq_key_id),
                                hex::encode(ed_sig.sig_sha256().0),
                            )
                            .detail("Hybrid ML-DSA-44 edition signature verified."),
                    ),
                    Err(code) => findings.push(
                        Finding::new(Check::Signatures, None, Status::Fail, code)
                            .detail("ML-DSA-44 edition signature verification failed."),
                    ),
                }
            }
        }
    } else if policy == PqPolicy::RequiredHybrid
        || pq_ref.edition_key_id.is_some()
        || pq_ref.edition_sig_sha256.is_some()
    {
        findings.push(
            Finding::new(Check::Signatures, None, Status::Fail, "PQ_KEY_MISSING")
                .detail("Missing ML-DSA-44 edition signature."),
        );
    }

    HybridCheckResult {
        findings,
        algorithm: Some(pq_ref.algorithm.clone()),
        key_ids,
    }
}

/// Verify the package's actual grant and edition commitments. Both formats
/// already compute the edition digest before entering this shared path.
pub(crate) fn review_package<I: stemproof_package::grant::OrderItems>(
    context: &mut crate::context::Context,
    purchase: &stemproof_package::grant::Purchase<I>,
    editor: Hash,
    pointer: Option<&PqManifestRef>,
    trailer: &[u8],
    policy: PqPolicy,
) -> Vec<Finding> {
    use stemproof_package::{digest, pq_tables::decode_sections};
    if pointer.is_none() && trailer.is_empty() && policy != PqPolicy::RequiredHybrid {
        return vec![];
    }
    let (Ok((keys, signatures)), Some(edition_digest)) =
        (decode_sections(trailer), context.edition_digest)
    else {
        return vec![Finding::error(Check::Signatures, "PQ_MISMATCH")];
    };
    let grants: Vec<_> = purchase
        .items
        .as_ref()
        .iter()
        .enumerate()
        .map(|(slot, item)| {
            let is_private = item.allowed_flags & 1024 != 0;
            GrantCheckInput {
                slot,
                musician: item.musician.0,
                is_private,
                pq_digest: if is_private {
                    digest::private_grant(purchase, item)
                } else {
                    digest::standing_grant(purchase, item)
                },
            }
        })
        .collect();
    let result = verify_hybrid(HybridCheckParams {
        network_id: &purchase.network_id.0,
        contract_id: &purchase.checkout.0,
        pq_ref: pointer,
        pqkg: keys.as_ref(),
        pqsg: signatures.as_ref(),
        grants: &grants,
        edition_editor: editor.0,
        edition_digest,
        policy,
    });
    // Metadata describes declared keys. Only the findings assert a match.
    if let Some(pointer) = pointer {
        context.pq_algorithm = result.algorithm;
        let mut ids: Vec<_> = pointer
            .grant_key_ids
            .iter()
            .flatten()
            .chain(pointer.edition_key_id.iter())
            .map(|id| hex::encode(id.0))
            .collect();
        ids.sort();
        ids.dedup();
        context.pq_key_ids = Some(ids);
    }
    result.findings
}
