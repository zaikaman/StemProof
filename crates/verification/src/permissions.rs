//! Recipe and delivery rights. Full authorization also requires a matching
//! brief and valid signatures, checked by scope::delivery.
use crate::{
    agreements,
    findings::{Check, Finding, Status},
};
use stemproof_audio::recipe::Recipe;
use stemproof_package::manifest::Manifest;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Delivery {
    Listening,
    Private,
    Backup,
}

const DISTRIBUTE: u16 = 1;
const HANDOFF: u16 = 2;
const TRIM: u16 = 4;
const OFFSET: u16 = 8;
const GAIN: u16 = 16;
const MUTE: u16 = 32;
const RECUT: u16 = 64;
const REVIEW: u16 = 128;

pub fn edits(track: stemproof_audio::recipe::Track, source: u32) -> [(u16, bool, &'static str); 4] {
    [
        (TRIM, track.from != 0 || track.to < source, "trim"),
        (OFFSET, track.start != 0, "entrance offset"),
        (GAIN, track.gain != 65536, "gain"),
        (MUTE, track.mute || track.gain == 0, "mute"),
    ]
}

pub fn check(m: &Manifest, frames: [u32; 3], delivery: Delivery) -> Vec<Finding> {
    let recipe = match Recipe::parse(&m.edition.recipe.0) {
        Ok(r) => r,
        Err(reason) => return vec![Finding::error(Check::Scope, reason)],
    };
    let locked = m.private_terms.iter().any(|g| g.flags & RECUT == 0);
    let mut rows = Vec::new();
    for (slot, grant) in m.private_terms.iter().enumerate() {
        let before = rows.len();
        let track = recipe.tracks[slot];
        let source = frames[slot];
        let fault = |reason| Finding::new(Check::Scope, Some(slot), Status::Fail, reason);
        if track.to > source {
            rows.push(
                fault("TRACK_RANGE")
                    .detail("Trim ends beyond the recorded source. Check the source and recipe.")
                    .values(source, track.to),
            );
        }
        rows.extend(agreements::editor_binding(m, slot));

        // Comparing every commitment against the edition simultaneously
        // enforces mutual equality and prevents kind-0 relabeling.
        if locked && recipe.kind != 0 && grant.flags & RECUT == 0 {
            rows.push(
                fault("ARRANGEMENT_MISMATCH")
                    .detail("This grant requires a kind-0 original.")
                    .values(0, recipe.kind),
            );
        }
        let (expected, actual) = if locked {
            (grant.initial_recipe, Some(m.edition.recipe))
        } else {
            (None, grant.initial_recipe)
        };
        if expected != actual {
            rows.push(
                fault("ARRANGEMENT_MISMATCH")
                    .detail(if locked {
                        "Use the exact original kind-0 arrangement committed by every musician."
                    } else {
                        "All three grants allow recuts. Their initial arrangements must be null."
                    })
                    .values(expected, actual),
            );
        }
        if grant.flags > 255 {
            rows.push(
                fault("INVALID_TERMS")
                    .detail("This grant uses reserved permission bits.")
                    .values(255, grant.flags),
            );
        }
        if grant.flags & REVIEW != 0 {
            rows.push(
                Finding::new(Check::Scope, Some(slot), Status::Unknown, "REVIEW_TERMS")
                    .detail("This agreement requires human review before use."),
            );
        }
        for (bit, active, operation) in [
            (DISTRIBUTE, true, "finished distribution"),
            (HANDOFF, delivery != Delivery::Listening, "source handoff"),
        ]
        .into_iter()
        .chain(edits(track, source))
        .chain([(RECUT, recipe.kind == 1, "recut")])
        {
            if active && grant.flags & bit == 0 {
                rows.push(
                    fault("PERMISSION_DENIED")
                        .detail(format!(
                            "Request permission for {operation} before delivery."
                        ))
                        .values(operation, false),
                );
            }
        }
        if rows.len() == before {
            rows.push(
                Finding::new(Check::Scope, Some(slot), Status::Pass, "PERMISSIONS_MATCH")
                    .detail("The stated rights allow this editor, arrangement and delivery mode."),
            );
        }
    }
    rows
}
