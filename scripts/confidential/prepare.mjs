import { weierstrass } from '@noble/curves/abstract/weierstrass.js'
import { permute } from '@zkpassport/poseidon2'
import { Barretenberg, BackendType, UltraHonkBackend } from '@aztec-foundation/bb.js'
import { Noir } from '@noir-lang/noir_js'
import { confidentialProfile } from '../../packages/stellar/src/deployment.ts'
import { initSync, confidentialOpening } from '../../generated/stemproof.js'
import { join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import { nativeToScVal } from '@stellar/stellar-sdk'
// OpenZeppelin stellar-confidential PR 1029 transfer circuit. See the
// rehearsal for its address encoding, verification key and disclosure limits.
const sha = (data) => createHash('sha256').update(data).digest()
const p = 21888242871839275222246405745257275088548364400416034343698204186575808495617n
const Point = weierstrass({
  p,
  n: 21888242871839275222246405745257275088696311157297823662689037894645226208583n,
  h: 1n,
  a: 0n,
  b: p - 17n,
  Gx: 0x083e7911d835097629f0067531fc15cafd79a89beecb39903f69572c636f4a5an,
  Gy: 0x1a7f5efaad7f315c25a918f30cc8d7333fccab7ad7c90f14de81bcc528f9935dn,
})
const G = Point.BASE,
  H = Point.fromAffine({
    x: 0x054aa86a73cb8a34525e5bbed6e43ba1198e860f5f3950268f71df4591bde402n,
    y: 0x209dcfbf2cfb57f9f6046f44d71ac6faf87254afc7407c04eb621a6287cac126n,
  })
const mask = (d, x, y) => permute([BigInt(d), x, y, 3n << 64n])
const hash = (...v) => mask(...v)[0]
const le = (s) => BigInt('0x' + Buffer.from(s).reverse().toString('hex'))
const addr = (s) => hash(1, le(s.slice(0, 28)), le(s.slice(28)))
const rand = () => le(randomBytes(31))
const bytes = (n) => Buffer.from(n.toString(16).padStart(64, '0'), 'hex')
const point = (P) => Buffer.concat([bytes(P.x), bytes(P.y)])
const pub = (s) => H.multiply(s)
const xy = (name, P) => ({ [name + '_x']: P.x, [name + '_y']: P.y })
async function prove(circuitPath, input, payload) {
  const circuit = JSON.parse(fs.readFileSync(circuitPath))
  if (
    sha(circuit.bytecode).toString('hex') !==
      '8d24aedcad33beb1ece91a0eedc246438a74014829157459a4913ee28b58a125' ||
    sha(JSON.stringify(circuit.abi)).toString('hex') !==
      '94bfa27b195e2082925e07d38c27d0fe0b18f186f392f11030d79590d2c886e1'
  )
    throw Error('Unexpected OpenZeppelin transfer circuit')
  const { witness } = await new Noir(circuit).execute(
    Object.fromEntries(Object.entries(input).map(([k, v]) => [k, v.toString()])),
  )
  const api = await Barretenberg.new({ backend: BackendType.Wasm, threads: 2 })
  const bb = new UltraHonkBackend(circuit.bytecode, api)
  try {
    const result = await bb.generateProof(witness, { verifierTarget: 'evm' })
    const vk = Buffer.from(await bb.getVerificationKey({ verifierTarget: 'evm' }))
    if (sha(vk).toString('hex') !== 'cdc1e38000d19bcec82a0832a04b44fbdec5ee24ecc9e1e639a9036b0dda04d8')
      throw Error('Unexpected verification key')
    if (!(await bb.verifyProof(result, { verifierTarget: 'evm' }))) throw Error('invalid proof')
    const map = (obj) =>
      nativeToScVal(obj, { type: Object.fromEntries(Object.keys(obj).map((k) => [k, ['symbol', null]])) })
    return map({ payload: map(payload), proof: Buffer.from(result.proof) }).toXDR()
  } finally {
    await api.destroy()
  }
}
async function transfer(circuitPath, token, sk, pvk, senderAuditor, recipientAuditor, v, r, v_transfer) {
  const addr_f = addr(token),
    vk = hash(2, sk, addr_f)
  const r_e = rand(),
    sigma = rand(),
    ecdh = (P) => {
      const S = P.multiply(r_e)
      return hash(13, S.x, S.y)
    }
  const secret = ecdh(pvk),
    blind = hash(5, secret, sigma),
    next = hash(4, vk, sigma)
  const commit = (n, r) => (n ? G.multiply(n) : Point.ZERO).add(r ? pub(r) : Point.ZERO)
  const c = commit(v_transfer, blind),
    cs = commit(v - v_transfer, next)
  const [vr, rr] = mask(12, ecdh(recipientAuditor), sigma),
    [vs, bs, rs] = mask(11, ecdh(senderAuditor), sigma)
  const fields = {
    v_tilde: (v_transfer + hash(6, secret, sigma)) % p,
    b_tilde: (v - v_transfer + hash(7, vk, sigma)) % p,
    sigma,
    v_tilde_aud_r: (v_transfer + vr) % p,
    r_tilde_aud_r: (blind + rr) % p,
    v_tilde_aud_s: (v_transfer + vs) % p,
    b_tilde_aud_s: (v - v_transfer + bs) % p,
    r_tilde_aud_s: (next + rs) % p,
  }
  const data = await prove(
    circuitPath,
    {
      sk,
      v,
      r_lo: r % (1n << 128n),
      r_hi: r >> 128n,
      v_transfer,
      r_e,
      ...xy('c_spend', commit(v, r)),
      ...xy('y', pub(sk)),
      ...xy('pvk_b', pvk),
      addr_f,
      ...xy('k_aud_r', recipientAuditor),
      ...xy('k_aud_s', senderAuditor),
      ...xy('c_spend_new', cs),
      ...xy('c_transfer', c),
      ...xy('r_e', pub(r_e)),
      ...fields,
    },
    {
      c_spend_new: point(cs),
      c_transfer: point(c),
      r_e_point: point(pub(r_e)),
      ...Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, bytes(v)])),
    },
  )
  return { data, blind, next }
}

function publicPoint(encoded) {
  if (typeof encoded !== 'string' || !/^[0-9a-f]{128}$/.test(encoded)) throw Error('Invalid public point')
  const value = Point.fromAffine({
    x: BigInt('0x' + encoded.slice(0, 64)),
    y: BigInt('0x' + encoded.slice(64)),
  })
  value.assertValidity()
  return value
}
function field(s) {
  if (typeof s !== 'string' || !/^(0|[1-9][0-9]{0,76})$/.test(s) || BigInt(s) >= p)
    throw Error('Invalid opening')
  return BigInt(s)
}
async function prepare() {
  const [, , openingPath, out] = process.argv
  const circuitPath = new URL('./transfer.json', import.meta.url)
  if (!openingPath || !out) throw Error('Expected wallet opening and output folder')
  const input = JSON.parse(fs.readFileSync(openingPath, 'utf8'))
  const sk = field(input.secret)
  const amount = field(input.amount)
  const available = field(input.available)
  if (!sk || !amount || amount > available || amount > 0x7fffffffffffffffn || available >= 1n << 127n)
    throw Error('Invalid transfer')
  const { data, blind, next } = await transfer(
    circuitPath,
    confidentialProfile.assetContract,
    sk,
    publicPoint(input.recipientPvk),
    publicPoint(input.senderAuditor),
    publicPoint(input.recipientAuditor),
    available,
    field(input.blinding),
    amount,
  )
  const value = Buffer.alloc(8)
  value.writeBigUInt64BE(amount)
  const opening = Buffer.concat([Buffer.from('SPV1'), sha(data), value, bytes(blind)])
  initSync({ module: fs.readFileSync(new URL('../../generated/stemproof_bg.wasm', import.meta.url)) })
  if (confidentialOpening(data, opening) !== amount) throw Error('Commitment mismatch')
  fs.mkdirSync(out, { mode: 0o700 })
  const write = (file, content) => fs.writeFileSync(join(out, file), content, { flag: 'wx', mode: 0o600 })
  write(
    'next.private.json',
    JSON.stringify({ available: String(available - amount), blinding: String(next) }),
  )
  write('opening.spview', opening)
  write('transfer.xdr', data)
  console.log('Prepared Testnet transfer', sha(data).toString('hex'))
}
prepare().catch(() => {
  // Never include witness values or the prover exception in the operator log.
  console.error(
    'Could not prepare the Testnet transfer. Check the pinned circuit, wallet inputs and unused output folder.',
  )
  process.exitCode = 1
})
