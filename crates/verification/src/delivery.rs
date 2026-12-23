//! Delivery always re-evaluates the actual inputs. A preflight decision can
//! authorize a signing prompt but cannot authorize any bytes leaving the studio.
use crate::{
    agreements,
    brief::Brief,
    findings::{Check, Finding, Status},
    identity,
    permissions::Delivery,
    policy, scope, settlement,
};
use serde::Serialize;
use stemproof_audio::{
    pcm::{mono, stereo},
    recipe::Recipe,
    render::render,
};
use stemproof_package::{evidence::Evidence, listening, manifest::Manifest, private, sidecar};

pub struct Inputs<'a> {
    pub evidence: Evidence<'a>,
    pub brief: &'a [u8],
    pub policy: &'a [u8],
    pub validators: &'a [u8],
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub ready_to_sign: bool,
    pub listening: bool,
    pub private: bool,
    pub backup: bool,
    pub blockers: Vec<Finding>,
}

impl Inputs<'_> {
    fn evaluate(&self) -> Result<(Decision, Vec<u8>), &'static str> {
        let e = &self.evidence;
        if e.proof.len() > stemproof_package::limits::PROOF {
            return Err("FIELD_LIMIT");
        }
        let m = Manifest::decode(e.manifest)?;
        let brief = Brief::decode(self.brief)?;
        let mut blockers = Vec::new();
        let [a, b, c] = e.sources;
        let sources = [mono(a, 48000, 1)?, mono(b, 48000, 1)?, mono(c, 48000, 1)?];
        for (i, source) in sources.iter().enumerate() {
            if source.digest() != m.purchase.items[i].source.0 {
                blockers.push(Finding::new(
                    Check::Audio,
                    Some(i),
                    Status::Fail,
                    "SOURCE_MISMATCH",
                ));
            }
        }
        let pcm = render(sources, &Recipe::parse(&m.edition.recipe.0)?)?;
        if stereo(&pcm)?.digest() != m.edition.master_digest.0 {
            blockers.push(Finding::error(Check::Audio, "MASTER_MISMATCH"))
        }
        blockers.extend(
            brief
                .check_edition(Some(m.edition.digest(&m.purchase)), pcm.len() / 4)
                .filter(|f| f.status != Status::Pass),
        );
        let roster = policy::read(self.policy, self.validators);
        blockers.extend(
            identity::check(&m, roster.as_ref().ok())
                .into_iter()
                .filter(|r| r.status != Status::Pass),
        );
        let payment = roster.and_then(|p| {
            settlement::verify(
                &m.purchase,
                m.edition.transaction_hash,
                e.proof,
                self.policy,
                self.validators,
                &p.epoch,
            )
        });
        if let Err(reason) = payment.as_ref() {
            blockers.push(Finding::error(Check::Settlement, reason))
        }
        let time = payment.ok().map(|s| s.purchased_at);
        let grants = agreements::grants(&m);
        let check = |mode| {
            scope::evaluate(
                &m,
                Some(&brief),
                sources.map(|s| s.frames()),
                time,
                mode,
                &grants,
            )
        };
        let clean = check(Delivery::Listening);
        let ready_to_sign = blockers.is_empty() && clean.iter().all(|f| f.status == Status::Pass);
        // Private scope is a strict superset, including all slot-level handoff failures.
        let private_scope = check(Delivery::Private);
        let handoff = private_scope.iter().all(|f| f.status == Status::Pass);
        blockers.extend(
            private_scope
                .into_iter()
                .filter(|f| f.status != Status::Pass),
        );
        let signed = m.edition.verify(&m.purchase).is_ok();
        if !signed {
            blockers.push(Finding::error(Check::Signatures, "BAD_EDITION_SIGNATURE"))
        }
        let listening = signed && ready_to_sign;
        let private = listening && handoff;
        Ok((
            Decision {
                ready_to_sign,
                listening,
                private,
                backup: private,
                blockers,
            },
            pcm,
        ))
    }
    pub fn inspect(&self) -> Result<Decision, &'static str> {
        Ok(self.evaluate()?.0)
    }
    pub fn write(&self, mode: Delivery) -> Result<Vec<u8>, &'static str> {
        let (decision, pcm) = self.evaluate()?;
        // Use the v1 struct field order even after a JSON journal round-trip.
        let manifest = Manifest::decode(self.evidence.manifest)?.encode()?;
        let evidence = Evidence {
            manifest: &manifest,
            ..self.evidence
        };
        match mode {
            Delivery::Listening if decision.listening => listening::write(&pcm),
            Delivery::Private if decision.private => private::write(&pcm, &evidence),
            Delivery::Backup if decision.backup => sidecar::write(&evidence),
            _ => Err("DELIVERY_BLOCKED"),
        }
    }
}
