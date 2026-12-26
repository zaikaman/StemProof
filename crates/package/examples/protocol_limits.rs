use stemproof_package::{limits, multitrack};

fn main() {
    println!(
        "{}",
        serde_json::json!({
            "conf": limits::CONF_MAX,
            "zkpf": limits::ZKPF_MAX,
            "wav": limits::WAV,
            "backup": multitrack::MAX_SIDECAR,
            "evidence": limits::EVIDENCE,
            "proof": limits::PROOF,
            "record": limits::RECORD,
            "pqkg": limits::PQKG_MAX,
            "pqsg": limits::PQSG_MAX,
        })
    );
}
