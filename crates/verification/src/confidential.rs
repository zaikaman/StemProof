//! Testnet settlement check. The certified invocation authenticates execution
//! of the enrolled token verifier. The view file is just one Pedersen opening,
//! never an account viewing key or the sender's balance randomness.
use crate::transfers::{account, bytes, contract, event, fields, symbol};
use ark_ec::CurveGroup;
use ark_ff::{BigInteger, PrimeField};
use ark_grumpkin::{Affine, Fq, Fr};
use serde::Serialize;
use sha2::{Digest, Sha256};
use stellar_xdr::{Limits, ReadXdr, ScVal};
use stemproof_package::{confidential::Section, grant::LicenseOrder, scalars::record, signatures};

const ZK_TOKEN: &str = "CDUIFLPIHGEYN2YUCOW6L63XELRJ5QF2IDTBYG6K4EZYE5KTWLVUP4QZ";
const ZK_CHECKOUT: &str = "CCXCWODGGUFHJMBGWBSRUGWXDE7EZWWIIMLPGRJEAIMWDKJ5W5SL4YBK";
pub(crate) const UNIFIED_CHECKOUT: &str =
    "CC3EIJ4V6QDMWPV36OKJYL7RE5PWISBUEGZ5CAMURT5KUMS5AY4WZKTJ";
const TOKEN: &str = "CBJUML7N62TDXWTBHQUWJFJD7MT25FECYLNXVSB733K7XLRERBNSSTTM";
const CHECKOUT: &str = "CDHSPVVIR7EYWPT6NKXBWH4KQZ5WQDBWHDRLFH5QQK3NU4YQJDQIYUWO";
const SAC: &str = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub status: &'static str,
    pub reason: &'static str,
    pub amount: Option<String>,
    pub proof_system: Option<&'static str>,
    pub order_id: Option<String>,
    pub tx: Option<String>,
    pub payer: Option<String>,
    pub payee: Option<String>,
    pub source: Option<String>,
    pub ledger: Option<u32>,
}

fn field<'a>(value: &'a ScVal, k: &str) -> Option<&'a ScVal> {
    let ScVal::Map(Some(map)) = value else {
        return None;
    };
    map.iter()
        .find(|x| x.key == ScVal::Symbol(symbol(k)))
        .map(|x| &x.val)
}

fn transfer(data: &[u8], zk: bool) -> Option<ScVal> {
    if data.len() > 32768 {
        return None;
    }
    let obj = ScVal::from_xdr(
        data,
        Limits {
            depth: 32,
            len: 32768,
        },
    )
    .ok()?;
    let ScVal::Bytes(proof) = field(&obj, "proof")? else {
        return None;
    };
    if proof.len() != if zk { 8000 } else { 14592 } {
        return None;
    }
    field(&obj, "payload").cloned()
}

// OpenZeppelin stellar-confidential v0.8.0, circuits/lib/src/lib.nr, G and H.
fn generator(x: &str, y: &str) -> Affine {
    let coord = |s: &str| Fq::from_be_bytes_mod_order(&hex::decode(s).expect("generator"));
    Affine::new(coord(x), coord(y))
}
pub fn opening(data: &[u8], key: &[u8]) -> Option<u64> {
    reconcile(data, key, true)
}
fn reconcile(data: &[u8], key: &[u8], zk: bool) -> Option<u64> {
    if key.len() != 76 || &key[..4] != b"SPV1" || key[4..36] != Sha256::digest(data)[..] {
        return None;
    }
    let amount = u64::from_be_bytes(key[36..44].try_into().ok()?);
    let r = Fq::from_be_bytes_mod_order(&key[44..]);
    if amount == 0
        || amount > i64::MAX as u64
        || r == Fq::from(0u64)
        || r.into_bigint().to_bytes_be() != key[44..]
    {
        return None;
    }
    let payload = transfer(data, zk)?;
    let g = generator(
        "083e7911d835097629f0067531fc15cafd79a89beecb39903f69572c636f4a5a",
        "1a7f5efaad7f315c25a918f30cc8d7333fccab7ad7c90f14de81bcc528f9935d",
    );
    let h = generator(
        "054aa86a73cb8a34525e5bbed6e43ba1198e860f5f3950268f71df4591bde402",
        "209dcfbf2cfb57f9f6046f44d71ac6faf87254afc7407c04eb621a6287cac126",
    );
    let point = (g * Fr::from(amount) + h * Fr::from_be_bytes_mod_order(&key[44..])).into_affine();
    let expected = [
        point.x.into_bigint().to_bytes_be(),
        point.y.into_bigint().to_bytes_be(),
    ]
    .concat();
    (field(&payload, "c_transfer")? == &bytes(&expected)).then_some(amount)
}

pub(crate) fn verify(data: &[u8], key: Option<&[u8]>, compliance: Option<&[u8]>) -> Option<Report> {
    let section = Section::decode(data).ok()?;
    let p: LicenseOrder = record(section.order).ok()?;
    let [x] = p.items.as_slice() else { return None };
    let asset = p.asset?;
    // Select the proof format by the authenticated deployment, never by user input.
    let zk = match (asset.encoded().as_str(), p.checkout.encoded().as_str()) {
        (ZK_TOKEN, crate::zk::CHECKOUT) | (ZK_TOKEN, UNIFIED_CHECKOUT) if compliance.is_some() => {
            true
        }
        _ if compliance.is_some() => return None,
        (ZK_TOKEN, ZK_CHECKOUT) | (ZK_TOKEN, UNIFIED_CHECKOUT) => true,
        (TOKEN, CHECKOUT) => false,
        _ => return None,
    };
    if p.native_sac.encoded() != SAC
        || x.payee.0 != x.musician.0
        || x.payee.1.is_some()
        || x.payee == p.payer
        || x.payee_mux_id.is_some()
        || x.slot != 0
        || x.price.0 != 0
        || x.min_price.0 != 0
        || x.allowed_flags & 1024 == 0
        || x.allowed_flags > 2047
        || x.granted_flags != x.allowed_flags & 1023
        || x.use_code != 1
        || x.terms != p.order_id
        || p.order_id.0[..] != Sha256::digest(section.transfer)[..]
        || signatures::verify_standing_grants(&p).is_err()
    {
        return None;
    }
    let payload = transfer(section.transfer, zk)?;
    let names = [
        "b_tilde",
        "b_tilde_aud_s",
        "r_e_point",
        "r_tilde_aud_r",
        "r_tilde_aud_s",
        "sigma",
        "v_tilde",
        "v_tilde_aud_r",
        "v_tilde_aud_s",
    ];
    let mut pairs = Vec::new();
    for name in names {
        pairs.push((name, field(&payload, name)?.clone()));
    }
    let sent = event(
        asset.0,
        vec![
            symbol("transfer").into(),
            account(p.payer.0),
            account(x.payee.0),
        ],
        fields::<9>(pairs.try_into().ok()?),
    );
    let mode = if compliance.is_some() { 2 } else { 1 };
    let digest = stemproof_package::digest::order_mode(&p, mode);
    let settled = event(
        p.checkout.0,
        vec![symbol("settled_v4").into(), bytes(&p.order_id.0)],
        fields([
            (
                "asset",
                ScVal::Address(stellar_xdr::ScAddress::Contract(contract(asset.0))),
            ),
            ("digest", bytes(&digest.0)),
            (
                "payee_mux_ids",
                ScVal::Vec(Some(vec![ScVal::Void].try_into().ok()?)),
            ),
            ("settlement_mode", ScVal::U32(mode)),
        ]),
    );
    let (tx, ledger) = crate::settlement::confidential(
        &p,
        section.proof,
        section.transfer,
        compliance,
        &[sent, settled],
        digest,
    )?;
    let (status, reason, amount) = match key {
        None => ("unknown", "VIEW_KEY_MISSING", None),
        Some(k) => (
            "pass",
            "CONFIDENTIAL_MATCH",
            Some(reconcile(section.transfer, k, zk)?.to_string()),
        ),
    };
    Some(Report {
        status,
        reason,
        amount,
        proof_system: Some(if zk {
            "UltraHonk-ZK"
        } else {
            "UltraHonk-non-ZK"
        }),
        tx: Some(hex::encode(tx)),
        order_id: Some(hex::encode(p.order_id.0)),
        source: Some(hex::encode(x.source.0)),
        ledger: Some(ledger),
        payer: Some(p.payer.encoded()),
        payee: Some(x.payee.encoded()),
    })
}
pub fn review(data: &[u8], key: Option<&[u8]>) -> Report {
    verify(data, key, None).unwrap_or(Report {
        status: "fail",
        reason: "CONFIDENTIAL_MISMATCH",
        amount: None,
        proof_system: None,
        tx: None,
        order_id: None,
        source: None,
        ledger: None,
        payer: None,
        payee: None,
    })
}

pub(crate) fn point(data: &[u8]) -> Option<Vec<u8>> {
    let payload = transfer(data, true)?;
    let ScVal::Bytes(point) = field(&payload, "c_transfer")? else {
        return None;
    };
    Some(point.to_vec())
}
