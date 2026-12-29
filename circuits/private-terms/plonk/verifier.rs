//! snarkjs PLONK over BN254, fixed domain 2^14, nine public inputs.
//! Shared by the Soroban host and arkworks. Wire offsets exclude the header.
use core::ops::{Add, Mul, Sub};

pub const VK: &[u8; 1088] = include_bytes!("vk.bin");
const N: u64 = 1 << 14;
pub trait Backend {
    type F: Clone + Eq + Add<Output = Self::F> + Mul<Output = Self::F> + Sub<Output = Self::F>;
    fn scalar(&self, raw: [u8; 32]) -> Self::F;
    fn encode(&self, x: &Self::F) -> [u8; 32];
    fn keccak(&self, parts: &[&[u8]]) -> [u8; 32];
    fn inverse(&self, x: Self::F) -> Self::F;
    fn pow(&self, x: &Self::F, exponent: u64) -> Self::F;
}

// The first 17 bases in the combined MSM. The last base is G1's generator.
pub fn bases(proof: &[u8]) -> impl Iterator<Item = &[u8]> {
    VK[..512]
        .chunks_exact(64)
        .chain(proof[..576].chunks_exact(64))
}

// Reject noncanonical inputs before hashing or reducing. Only Fiat-Shamir
// challenges may be reduced from arbitrary 256-bit strings.
pub fn canonical(b: &impl Backend, inputs: &[u8], proof: &[u8]) -> bool {
    inputs.len() == 288
        && proof.len() == 768
        && inputs
            .chunks_exact(32)
            .chain(proof[576..].chunks_exact(32))
            .all(|x| b.encode(&b.scalar(x.try_into().unwrap())) == x)
}

pub fn coefficients<B: Backend>(
    backend: &B,
    inputs: &[u8],
    proof: &[u8],
) -> Option<([B::F; 18], B::F)> {
    let word =
        |bytes: &[u8], i: usize| backend.scalar(bytes[i * 32..i * 32 + 32].try_into().unwrap());
    let int = |n: u64| {
        let mut raw = [0; 32];
        raw[24..].copy_from_slice(&n.to_be_bytes());
        backend.scalar(raw)
    };
    let zero = int(0);
    let one = int(1);
    let hash = |parts: &[&[u8]]| backend.scalar(backend.keccak(parts));
    let enc = |x| backend.encode(x);
    let beta = hash(&[&VK[..512], inputs, &proof[..192]]);
    let gamma = hash(&[&enc(&beta)]);
    let alpha = hash(&[&enc(&beta), &enc(&gamma), &proof[192..256]]);
    let xi = hash(&[&enc(&alpha), &proof[256..448]]);
    let v = hash(&[&enc(&xi), &proof[576..]]);
    let u = hash(&[&proof[448..576]]);
    let xn = backend.pow(&xi, N);
    let zh = xn.clone() - one.clone();
    if zh == zero {
        return None;
    }

    // L_i(xi) = w^i (xi^n - 1) / (n (xi - w^i)). The VK includes
    // k1, k2 and w^1 through w^8 after the two G2 points.
    let mut public = zero.clone();
    let mut boundary = zero.clone();
    for i in 0..9 {
        let root = if i == 0 {
            one.clone()
        } else {
            word(VK, 25 + i)
        };
        let l = root.clone() * zh.clone() * backend.inverse(int(N) * (xi.clone() - root));
        if i == 0 {
            boundary = l.clone() * alpha.clone() * alpha.clone();
        }
        public = public + l * word(inputs, i);
    }

    let [a, b, c, s1, s2, zw] = core::array::from_fn(|i| word(proof, 18 + i));
    let permutation = (a.clone() + beta.clone() * s1.clone() + gamma.clone())
        * (b.clone() + beta.clone() * s2.clone() + gamma.clone())
        * alpha.clone()
        * zw.clone();
    let bx = beta.clone() * xi.clone();
    let z = alpha
        * (a.clone() + bx.clone() + gamma.clone())
        * (b.clone() + word(VK, 24) * bx.clone() + gamma.clone())
        * (c.clone() + word(VK, 25) * bx + gamma.clone())
        + boundary.clone()
        + u.clone();
    let v2 = v.clone() * v.clone();
    let v3 = v2.clone() * v.clone();
    let v4 = v3.clone() * v.clone();
    let v5 = v4.clone() * v.clone();
    let evaluation = public
        + boundary
        + permutation.clone() * (c.clone() + gamma)
        + v.clone() * a.clone()
        + v2.clone() * b.clone()
        + v3.clone() * c.clone()
        + v4.clone() * s1
        + v5.clone() * s2
        + u.clone() * zw;
    let quotient = zero.clone() - zh;
    // B = F - E + xi Wxi + u xi w Wxiw. Check e(-Wxi-u Wxiw, X_2) e(B, G2) = 1.
    Some((
        [
            a.clone() * b.clone(),
            a,
            b,
            c,
            one,
            v4,
            v5,
            zero.clone() - permutation * beta,
            v,
            v2,
            v3,
            z,
            quotient.clone(),
            quotient.clone() * xn.clone(),
            quotient * xn.clone() * xn,
            xi.clone(),
            u.clone() * xi * word(VK, 26),
            zero - evaluation,
        ],
        u,
    ))
}
