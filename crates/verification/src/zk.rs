//! The public checkout authenticates the token transfer. Check the fresh
//! compliance proof independently, without loading a viewing key or wallet.
use ark_bn254::{Bn254, Fq, Fq2, Fr, G1Affine, G2Affine};
use ark_ec::{AffineRepr, CurveGroup, pairing::Pairing};
use ark_ff::{BigInteger, PrimeField, Zero};
use serde::Serialize;
use sha2::{Digest, Sha256};
use stemproof_package::{
    confidential::Section as Payment,
    digest,
    grant::LicenseOrder,
    scalars::record,
    zk_table::{SIZE, Section},
};

pub(crate) const CHECKOUT: &str = "CATWQBQ4RZPFKSDQYJHZRY2Z5LVYKIIDOI3UERZFLQBQVB75RQ2G2EGK";
pub(crate) const VK: &[u8] = include_bytes!("../../../circuits/private-terms/vk.bin");
const MISMATCH: &str = "ZK_INPUT_MISMATCH";
const INVALID: &str = "ZK_PROOF_INVALID";
const UNTRUSTED: &str = "ZK_VK_UNTRUSTED";
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub status: &'static str,
    pub reason: &'static str,
    pub vk_hash: String,
    pub brief_commitment: Option<String>,
    pub terms_commitment: Option<String>,
    pub order_id: Option<String>,
    pub tx: Option<String>,
    pub ledger: Option<u32>,
    pub payer: Option<String>,
    pub source: Option<String>,
    pub granted_flags: Option<u16>,
}

fn field<F: PrimeField>(b: &[u8]) -> Option<F> {
    let f = F::from_be_bytes_mod_order(b);
    (f.into_bigint().to_bytes_be() == b).then_some(f)
}
fn g1(b: &[u8]) -> Option<G1Affine> {
    let p = G1Affine::new_unchecked(field(&b[..32])?, field(&b[32..64])?);
    (p.is_on_curve() && p.is_in_correct_subgroup_assuming_on_curve()).then_some(p)
}
fn fp2(b: &[u8]) -> Option<Fq2> {
    Some(Fq2::new(field::<Fq>(&b[32..64])?, field(&b[..32])?))
}
fn g2(b: &[u8]) -> Option<G2Affine> {
    let p = G2Affine::new_unchecked(fp2(b)?, fp2(&b[64..])?);
    (p.is_on_curve() && p.is_in_correct_subgroup_assuming_on_curve()).then_some(p)
}
fn pairing(s: &Section) -> Option<()> {
    let mut sum = g1(&VK[448..])?.into_group();
    for (point, input) in VK[512..].chunks_exact(64).zip(s.signals.chunks_exact(32)) {
        sum += g1(point)? * field::<Fr>(input)?;
    }
    Bn254::multi_pairing(
        [
            g1(s.proof)?,
            -g1(VK)?,
            -sum.into_affine(),
            -g1(&s.proof[192..])?,
        ],
        [
            g2(&s.proof[64..])?,
            g2(&VK[64..])?,
            g2(&VK[192..])?,
            g2(&VK[320..])?,
        ],
    )
    .is_zero()
    .then_some(())
}
fn verify(data: &[u8], brief: &str, r: &mut Report) -> Result<(), &'static str> {
    let (raw, conf) = data.split_at_checked(SIZE).ok_or(MISMATCH)?;
    let s = Section::decode(raw).ok_or(MISMATCH)?;
    let payment = Payment::decode(conf).map_err(|_| MISMATCH)?;
    let p: LicenseOrder = record(payment.order).map_err(|_| MISMATCH)?;
    let checkout = p.checkout.encoded();
    let policy_bytes: &[u8] = if checkout == CHECKOUT {
        include_bytes!("../../../fixtures/compliance/policy.json")
    } else if checkout == crate::confidential::UNIFIED_CHECKOUT {
        include_bytes!("../../../fixtures/trust/v4-policy.json")
    } else {
        return Err(MISMATCH);
    };
    let policy = crate::policy::read(
        policy_bytes,
        include_bytes!("../../../fixtures/trust/validators.toml"),
    )
    .map_err(|_| UNTRUSTED)?;
    if !policy.zk_verifying_keys.iter().any(|k| k.0 == s.vk) {
        return Err(UNTRUSTED);
    }
    let [x] = p.items.as_slice() else {
        return Err(MISMATCH);
    };
    let binding = [
        p.network_id.0,
        p.checkout.0,
        p.order_id.0,
        digest::private_grant(&p, x).0,
    ]
    .concat();
    let context = Sha256::digest(&binding);
    let mut inputs = x.agreement_digest.0.to_vec();
    if brief.len() != 64 || hex::encode(&s.signals[32..64]) != brief {
        return Err(MISMATCH);
    }
    inputs.extend(&s.signals[32..64]);
    for half in context.chunks_exact(16) {
        inputs.extend([0; 16]);
        inputs.extend(half)
    }
    inputs.extend(crate::confidential::point(payment.transfer).ok_or(MISMATCH)?);
    for n in [x.granted_flags as u64, x.valid_from.0, x.valid_until.0] {
        inputs.extend([0; 24]);
        inputs.extend(n.to_be_bytes())
    }
    if binding != s.binding || inputs != s.signals || p.network_id.0 != policy.network().id() {
        return Err(MISMATCH);
    }
    pairing(&s).ok_or(INVALID)?;
    let paid = crate::confidential::verify(conf, None, Some(raw)).ok_or(MISMATCH)?;
    if !paid
        .ledger
        .is_some_and(|n| (policy.first_ledger..=policy.last_ledger).contains(&n))
    {
        return Err(UNTRUSTED);
    }
    r.brief_commitment = Some(brief.into());
    r.terms_commitment = Some(hex::encode(x.agreement_digest.0));
    r.granted_flags = Some(x.granted_flags);
    r.tx = paid.tx;
    r.ledger = paid.ledger;
    r.payer = paid.payer;
    r.source = paid.source;
    r.order_id = paid.order_id;
    Ok(())
}
pub fn review(data: &[u8], brief: &str) -> Report {
    let mut result = Report {
        status: "fail",
        reason: MISMATCH,
        vk_hash: hex::encode(Sha256::digest(VK)),
        brief_commitment: None,
        terms_commitment: None,
        order_id: None,
        tx: None,
        ledger: None,
        payer: None,
        source: None,
        granted_flags: None,
    };
    match verify(data, brief, &mut result) {
        Ok(()) => {
            result.status = "pass";
            result.reason = "ZK_PROOF_MATCH"
        }
        Err(reason) => result.reason = reason,
    }
    result
}
