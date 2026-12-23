use stemproof_package::{limits, multitrack};

fn main() {
    println!(
        "{}",
        serde_json::json!({
            "wav": limits::WAV,
            "backup": multitrack::MAX_SIDECAR,
            "evidence": limits::EVIDENCE,
            "proof": limits::PROOF,
            "record": limits::RECORD,
        })
    );
}
