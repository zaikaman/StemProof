use crate::{
    brief::Brief,
    context::{Context, Transfer},
    findings::*,
    identity, policy,
    review::Report,
    settlement,
};
use externalize_core::Network;
use sha2::{Digest, Sha256};
use stemproof_audio::pcm::stereo;
use stemproof_package::{digest, multitrack::Sidecar, scalars::Decimal};

const TESTNET_USDC_SAC: &str = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";

fn known_asset_symbol(
    network_id: &[u8; 32],
    native_sac: stemproof_package::scalars::Address<true>,
    asset: stemproof_package::scalars::Address<true>,
) -> Option<String> {
    if asset == native_sac {
        return Some("XLM".into());
    }
    let testnet_id: [u8; 32] = Sha256::digest(Network::TESTNET.as_bytes()).into();
    if network_id == &testnet_id && asset.encoded() == TESTNET_USDC_SAC {
        return Some("USDC".into());
    }
    None
}

fn audio(pcm: &[u8], side: &Sidecar) -> Result<(), &'static str> {
    let m = &side.manifest;
    let recipe = m.recipe()?;
    if pcm.len() != 4 * recipe.frames as usize || stereo(pcm)?.digest() != m.edition.master_digest.0
    {
        return Err("MASTER_MISMATCH");
    }
    let mut frames = pcm.chunks_exact(4);
    recipe.stream(&side.sources, |pair| {
        let actual = frames.next().ok_or("MASTER_MISMATCH")?;
        if actual[..2] != pair[0].to_le_bytes() || actual[2..] != pair[1].to_le_bytes() {
            return Err("PCM_MISMATCH");
        }
        Ok(())
    })?;
    Ok(())
}

pub fn review(
    wav: &[u8],
    backup: &[u8],
    brief: &[u8],
    policy_bytes: &[u8],
    validators: &[u8],
) -> Report {
    review_evidence(wav, backup, brief, policy_bytes, validators, false)
}

pub(crate) fn review_embedded(
    wav: &[u8],
    evidence: &[u8],
    brief: &[u8],
    policy: &[u8],
    validators: &[u8],
) -> Report {
    review_evidence(wav, evidence, brief, policy, validators, true)
}

fn review_evidence(
    wav: &[u8],
    backup: &[u8],
    brief: &[u8],
    policy_bytes: &[u8],
    validators: &[u8],
    is_embedded: bool,
) -> Report {
    let b = if brief.is_empty() {
        Err("NO_BRIEF")
    } else {
        Brief::decode(brief)
    };
    let policy = policy::read(policy_bytes, validators);
    let pq_policy = policy
        .as_ref()
        .ok()
        .and_then(|p| p.pq_policy)
        .unwrap_or_default();
    let mut context = Context::external(b.as_ref().ok(), policy.as_ref().ok(), policy_bytes);
    context.backup_used = !is_embedded;
    let mut findings = vec![];
    let mut schema = "stemproof/review/1";
    let pass = |check, code| Finding::new(check, None, Status::Pass, code);
    let mut frames = 0;
    let parsed = crate::rendition::read_container(wav).and_then(|container| {
        let pcm = container.pcm;
        let embedded = container.embedded;
        frames = pcm.len() / 4;
        if embedded.as_deref() != is_embedded.then_some(backup) {
            return Err("AMBIGUOUS_EVIDENCE");
        }
        context.master_digest = Some(hex::encode(stereo(&pcm)?.digest()));
        Ok((pcm, Sidecar::decode(backup)?))
    });
    match parsed {
        Err(reason) => {
            let check = match reason {
                "BAD_GRANT" | "BAD_EDITION_SIGNATURE" | "TERMS_CHANGED" => Check::Signatures,
                "SOURCE_MISMATCH" => Check::Audio,
                "REVIEW_TERMS" | "PERMISSION_DENIED" | "WRONG_EDITOR" | "ARRANGEMENT_MISMATCH" => {
                    Check::Scope
                }
                "PROOF_INCOMPLETE" => Check::Settlement,
                _ => Check::Structure,
            };
            findings.push(Finding::error(check, reason))
        }
        Ok((pcm, side)) => {
            let m = &side.manifest;
            let p = &m.purchase;
            if m.schema == "stemproof/manifest/4" {
                schema = "stemproof/review/2";
            }
            context.order_digest = Some(digest::order(p));
            context.edition_digest = m.edition_digest().ok();
            // Sidecar decoding verifies every inline signature and owner binding.
            // A hybrid policy also requires all slots and the editor to be covered.
            let complete =
                m.edition.hybrid.is_some() && p.items.iter().all(|x| x.inline_pq_index.is_some());
            if !complete || m.pq.is_some() || !side.trailer.is_empty() {
                findings.extend(crate::pq::review_package(
                    &mut context,
                    p,
                    m.edition.editor,
                    m.pq.as_ref(),
                    side.trailer,
                    pq_policy,
                ));
            }
            // Sidecar::decode verified these wallet bindings and grant signatures.
            // Inline grants alone do not satisfy a policy requiring a hybrid edition.
            if m.pq.is_none() && side.trailer.is_empty() {
                let mut ids = Vec::new();
                if let Some(ed) = &m.edition.hybrid {
                    ids.push(hex::encode(
                        stemproof_package::pq_tables::PqKeyEntry::compute_key_id(&ed.public_key.0),
                    ));
                    findings.push(
                        Finding::new(Check::Signatures, None, Status::Pass, "PQ_MATCH")
                            .detail("Wallet-bound ML-DSA-44 edition signature verified."),
                    );
                }
                for item in &p.items {
                    if let (Some(_), Some(id)) = (item.inline_pq_index, item.pq_key_id) {
                        ids.push(hex::encode(id.0));
                        findings.push(
                            Finding::new(
                                Check::Signatures,
                                Some(item.slot.into()),
                                Status::Pass,
                                "PQ_MATCH",
                            )
                            .detail("Wallet-bound ML-DSA-44 grant signature verified."),
                        );
                    }
                }
                if !ids.is_empty() {
                    ids.sort();
                    ids.dedup();
                    context.pq_algorithm = Some("ML-DSA-44".into());
                    context.pq_key_ids = Some(ids);
                }
            }
            findings.push(pass(Check::Structure, "PACKAGE_VALID"));
            findings.push(pass(Check::Signatures, "SIGNATURES_MATCH"));
            findings.push(match audio(&pcm, &side) {
                Ok(()) => pass(Check::Audio, "PCM_MATCH"),
                Err("MASTER_MISMATCH") => {
                    if let Ok(recipe) = side.manifest.recipe()
                        && let Ok(diff) = stemproof_audio::diff::analyze_streaming(
                            recipe.frames as usize,
                            &pcm,
                            |from, to, emit| {
                                recipe.stream_range(&side.sources, from as u32, to as u32, emit)?;
                                Ok(())
                            },
                        )
                    {
                        Finding::error(Check::Audio, "MASTER_MISMATCH")
                            .detail(crate::rendition::diff_summary(&diff))
                            .values(
                                side.manifest.edition.master_digest,
                                serde_json::json!({
                                    "masterDigest": context.master_digest,
                                    "diff": crate::rendition::diff_json(&diff),
                                }),
                            )
                    } else {
                        Finding::error(Check::Audio, "MASTER_MISMATCH")
                    }
                }
                Err(code) => Finding::error(Check::Audio, code),
            });
            findings.extend(identity::order(p, m.edition.editor, policy.as_ref().ok()));
            match b.as_ref() {
                Err(code) => findings.push(Finding::error(Check::Scope, code)),
                Ok(b) => {
                    for (i, t) in m.private_terms.iter().enumerate() {
                        let reason = if b.campaign_id != t.campaign_id {
                            Some("CAMPAIGN_MISMATCH")
                        } else if b.recipient_id != t.recipient_id {
                            Some("RECIPIENT_MISMATCH")
                        } else if b.use_code != t.use_code
                            || !(t.valid_from.0..t.valid_until.0).contains(&b.use_at.0)
                        {
                            Some("OUT_OF_SCOPE")
                        } else {
                            None
                        };
                        findings.push(Finding::new(
                            Check::Scope,
                            Some(i),
                            if reason.is_some() {
                                Status::Fail
                            } else {
                                Status::Pass
                            },
                            reason.unwrap_or("PERMISSIONS_MATCH"),
                        ));
                    }
                }
            }
            let tx = m.edition.transaction_hash;
            match policy.and_then(|policy| {
                settlement::verify_licenses_detail(p, tx, side.proof, &policy, validators)
            }) {
                Err(code) => findings.push(Finding::error(Check::Settlement, code)),
                Ok(s) => {
                    context.tx_hash = Some(tx);
                    context.network_id = Some(p.network_id);
                    context.ledger = Some(s.ledger);
                    context.purchased_at = Some(Decimal(s.purchased_at));
                    context.smart_account = s.smart_account;
                    context.delegate_id = s.delegate_id;
                    if context.smart_account.is_some() {
                        findings.push(pass(Check::Settlement, "DELEGATION_VALID"));
                    }
                    context.transfers = Some(
                        p.items
                            .iter()
                            .filter(|x| x.payee != p.payer)
                            .map(|x| Transfer {
                                payee: x.payee,
                                stroops: x.price,
                                payee_mux_id: x.payee_mux_id,
                            })
                            .collect(),
                    );
                    if let Some(asset) = p.asset {
                        context.asset = Some(asset);
                        context.asset_symbol =
                            known_asset_symbol(&p.network_id.0, p.native_sac, asset);
                        context.payee_mux_ids =
                            Some(p.items.iter().map(|x| x.payee_mux_id).collect());
                        findings.push(pass(Check::Settlement, "ASSET_MATCH"));
                        if p.items.iter().any(|x| x.payee_mux_id.is_some()) {
                            findings.push(pass(Check::Settlement, "MUXED_PAYEE_MATCH"));
                        }
                    }
                    findings.push(pass(Check::Settlement, "TRANSFERS_MATCH"));
                }
            }
        }
    }
    if let Ok(b) = b.as_ref() {
        let valid = findings.iter().all(|f| {
            !matches!(f.check, Check::Signatures | Check::Audio) || f.status == Status::Pass
        });
        findings.extend(b.check_edition(context.edition_digest.filter(|_| valid), frames));
    }
    for check in CHECKS {
        if !findings.iter().any(|f| f.check == check) {
            findings.push(Finding::error(check, "UNAVAILABLE"))
        }
    }
    findings.sort_by_key(|f| (f.check, f.target));
    Report {
        schema,
        overall: overall(&findings),
        context,
        findings,
        manifest: None,
    }
}
pub fn verify(
    wav: &[u8],
    backup: &[u8],
    brief: &[u8],
    policy_bytes: &[u8],
    validators: &[u8],
) -> Result<u32, &'static str> {
    let r = review(wav, backup, brief, policy_bytes, validators);
    if r.overall != Status::Pass {
        return Err(r
            .findings
            .iter()
            .find(|f| f.status == r.overall && f.reason.as_str() != "UNAVAILABLE")
            .map_or("UNAVAILABLE", |f| f.reason.as_str()));
    }
    r.context.ledger.ok_or("PROOF_INCOMPLETE")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_asset_symbol_matches_only_native_and_testnet_usdc() {
        let testnet_id: [u8; 32] = Sha256::digest(Network::TESTNET.as_bytes()).into();
        let other_net = [9u8; 32];
        let parse = |s: &str| {
            serde_json::from_value::<stemproof_package::scalars::Address<true>>(
                serde_json::Value::String(s.into()),
            )
            .unwrap()
        };
        let native = parse("CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC");
        let usdc = parse(TESTNET_USDC_SAC);
        let custom = parse("CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD");

        assert_eq!(
            known_asset_symbol(&testnet_id, native, native).as_deref(),
            Some("XLM")
        );
        assert_eq!(
            known_asset_symbol(&testnet_id, native, usdc).as_deref(),
            Some("USDC")
        );
        assert_eq!(known_asset_symbol(&other_net, native, usdc), None);
        assert_eq!(known_asset_symbol(&testnet_id, native, custom), None);
    }
}
