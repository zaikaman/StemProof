// Generates and signs v4 Testnet marketplace cues covering negotiable XLM listings,
// Circle Testnet USDC (including a 3-wallet pack), CAP-84 W-address treasury payouts,
// hybrid Ed25519 + ML-DSA-44 inline proofs, a preview-only recording, and an
// intentionally unfunded USDC payee for fail-closed preflight testing.
//
// Usage:
//   node scripts/fixtures/arrangement-catalog-v4.mjs --render-only
//   node scripts/fixtures/arrangement-catalog-v4.mjs --setup-wallets
//   node scripts/fixtures/arrangement-catalog-v4.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { CATALOG } from '../../packages/stellar/src/deployment.ts'
import { TESTNET_USDC, USDC_ISSUER, encodeTreasury, payoutTarget } from '../../packages/stellar/src/assets.ts'
import { PQ_CTX_STANDING_GRANT, formatWalletPqBindText } from '../../packages/stellar/src/pqKeys.ts'
import { validateRecording } from '../../apps/workspace-service/src/catalogValidation.ts'
import * as wasm from '../../generated/stemproof.js'

const { Asset, Horizon, Keypair, Operation, StrKey, TransactionBuilder } = createRequire(
  new URL('../../packages/stellar/package.json', import.meta.url),
)('@stellar/stellar-sdk')

assert.equal(CATALOG.network, 'testnet')
wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

const args = new Set(process.argv.slice(2))
const renderOnly = args.has('--render-only')
const setupWallets = args.has('--setup-wallets')

const home = join(process.env.LOCALAPPDATA ?? '', 'StemProof')
const configDir = join(home, 'standing-v2')
const stellarBin = join(home, 'tools/bin/stellar.exe')
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org')
const usdcAsset = new Asset('USDC', USDC_ISSUER)

const rate = 48000
const sin = (cycles) => Math.sin(2 * Math.PI * cycles)
const enc = (value) => Buffer.from(JSON.stringify(value))
const hex = (bytes) => Buffer.from(bytes).toString('hex')

const baseRow = JSON.parse(readFileSync('fixtures/arrangement-catalog.json', 'utf8'))[0]
const { validFrom, validUntil } = baseRow.grant

const SPECS = [
  {
    keyName: 'v4-camila',
    title: 'Amber Snare',
    artistName: 'Camila',
    file: 'amber-snare',
    genre: 'Indie',
    bpm: 102,
    musicalKey: 'A minor',
    energy: 0.68,
    root: 45,
    bars: [[0, 3], [5, 3], [3, 4], [7, 4]],
    voice: 'snare',
    pattern: 'x...x..xx...x.x.',
    price: '25000000',
    asset: 'XLM',
    allowedFlags: 831,
    seeded: false,
    tags: ['drums', 'snare', 'indie', 'negotiable'],
    note: 'Open Testnet negotiation listing (seeded = false). Recut is locked (bit 64 off) so buyers can request an upgraded license via encrypted offers.',
  },
  {
    keyName: 'v4-rohan',
    title: 'Velvet Bass',
    artistName: 'Rohan',
    file: 'velvet-bass',
    genre: 'Soul',
    bpm: 102,
    musicalKey: 'A minor',
    energy: 0.64,
    root: 33,
    bars: [[0, 3], [5, 3], [3, 4], [7, 4]],
    voice: 'bass',
    pattern: 'x..x..x...x.x...',
    price: '30000000',
    asset: 'XLM',
    allowedFlags: 831,
    seeded: false,
    tags: ['bass', 'soul', 'warm', 'negotiable'],
    note: 'Open Testnet negotiation listing (seeded = false). Recut is locked (bit 64 off) so buyers can request an upgraded license via encrypted offers.',
  },
  {
    keyName: 'v4-tessa',
    title: 'Quartz Pulse',
    artistName: 'Tessa',
    file: 'quartz-pulse',
    genre: 'House',
    bpm: 122,
    musicalKey: 'D minor',
    energy: 0.84,
    root: 38,
    bars: [[0, 3], [8, 4], [5, 3], [7, 4]],
    voice: 'kick',
    pattern: 'x...x...x...x...',
    price: '1000000',
    asset: 'USDC',
    needsUsdcTrustline: true,
    allowedFlags: 895,
    tags: ['Pack: Clearline', 'drums', 'house', 'usdc'],
    note: 'Priced in Circle Testnet USDC with a funded classic payee trustline for single-currency multi-payee checkout.',
  },
  {
    keyName: 'v4-omar',
    title: 'Copper Sub',
    artistName: 'Omar',
    file: 'copper-sub',
    genre: 'House',
    bpm: 122,
    musicalKey: 'D minor',
    energy: 0.78,
    root: 38,
    bars: [[0, 3], [8, 4], [5, 3], [7, 4]],
    voice: 'sub',
    pattern: '..x...x...x..x..',
    price: '1500000',
    asset: 'USDC',
    needsUsdcTrustline: true,
    allowedFlags: 895,
    tags: ['Pack: Clearline', 'bass', 'house', 'usdc'],
    note: 'Priced in Circle Testnet USDC with a funded classic payee trustline for single-currency multi-payee checkout.',
  },
  {
    keyName: 'v4-linh',
    title: 'Prism Chords',
    artistName: 'Linh',
    file: 'prism-chords',
    genre: 'House',
    bpm: 122,
    musicalKey: 'D minor',
    energy: 0.74,
    root: 50,
    bars: [[0, 3], [8, 4], [5, 3], [7, 4]],
    voice: 'chords',
    pattern: 'x..x..x.....x...',
    price: '2000000',
    asset: 'USDC',
    needsUsdcTrustline: true,
    allowedFlags: 879,
    tags: ['Pack: Clearline', 'keys', 'house', 'usdc'],
    note: 'Priced in Circle Testnet USDC with a funded classic payee trustline; gain edits are locked.',
  },
  {
    keyName: 'v4-label-1',
    title: 'Vault Kick',
    artistName: 'Northstar Label',
    file: 'vault-kick',
    genre: 'Cinematic',
    bpm: 100,
    musicalKey: 'C minor',
    energy: 0.76,
    root: 36,
    bars: [[0, 3], [3, 4], [5, 3], [7, 4]],
    voice: 'taiko',
    pattern: 'x.....x...x...x.',
    price: '2500000',
    asset: 'USDC',
    muxId: '81001',
    allowedFlags: 895,
    tags: ['drums', 'cinematic', 'treasury', 'usdc'],
    note: 'Routes Circle Testnet USDC payout to a CAP-84 muxed contract W-address treasury (routing ID 81001).',
  },
  {
    keyName: 'v4-label-2',
    title: 'Ledger Brass',
    artistName: 'Meridian Publishing',
    file: 'ledger-brass',
    genre: 'Orchestral',
    bpm: 100,
    musicalKey: 'C minor',
    energy: 0.72,
    root: 48,
    bars: [[0, 3], [3, 4], [5, 3], [7, 4]],
    voice: 'pad',
    pattern: 'x.......x.......',
    price: '3000000',
    asset: 'USDC',
    muxId: '81002',
    allowedFlags: 863,
    tags: ['brass', 'orchestral', 'treasury', 'usdc'],
    note: 'Routes Circle Testnet USDC payout to a CAP-84 muxed contract W-address treasury (routing ID 81002); mute is locked.',
  },
  {
    keyName: 'v4-sora',
    title: 'Lattice Bell',
    artistName: 'Sora',
    file: 'lattice-bell',
    genre: 'Ambient',
    bpm: 78,
    musicalKey: 'G major',
    energy: 0.42,
    root: 55,
    bars: [[0, 4], [-5, 4], [-3, 3], [-7, 4]],
    voice: 'bell',
    pattern: 'x.....x...x.....',
    price: '40000000',
    asset: 'XLM',
    pq: true,
    allowedFlags: 895,
    tags: ['bell', 'ambient', 'ml-dsa-44', 'post-quantum'],
    note: 'Signed with a hybrid Ed25519 + ML-DSA-44 inline post-quantum grant verified offline.',
  },
  {
    keyName: 'v4-kofi',
    title: 'Cipher Pad',
    artistName: 'Kofi',
    file: 'cipher-pad',
    genre: 'Electronic',
    bpm: 116,
    musicalKey: 'E minor',
    energy: 0.66,
    root: 52,
    bars: [[0, 3], [5, 3], [3, 4], [-2, 4]],
    voice: 'pad',
    pattern: 'x.......x...x...',
    price: '2000000',
    asset: 'USDC',
    needsUsdcTrustline: true,
    pq: true,
    allowedFlags: 895,
    tags: ['pad', 'electronic', 'ml-dsa-44', 'usdc'],
    note: 'Priced in Circle Testnet USDC and signed with a hybrid Ed25519 + ML-DSA-44 inline post-quantum grant.',
  },
  {
    keyName: 'v4-elena',
    title: 'Holdback Motif',
    artistName: 'Elena',
    file: 'holdback-motif',
    genre: 'Cinematic',
    bpm: 90,
    musicalKey: 'F minor',
    energy: 0.46,
    root: 53,
    bars: [[0, 3], [-4, 4], [3, 4], [-2, 4]],
    voice: 'bell',
    pattern: 'x...x.......x...',
    price: '50000000',
    asset: 'XLM',
    allowedFlags: 128,
    tags: ['motif', 'cinematic', 'preview-only', 'approval-required'],
    note: 'Preview-only recording (approval bit 128 set, distribution/handoff bits cleared). Cannot enter checkout directly.',
  },
  {
    keyName: 'v4-unfunded',
    title: 'Dryline Loop',
    artistName: 'Harbor Demo',
    file: 'dryline-loop',
    genre: 'Lo-Fi',
    bpm: 86,
    musicalKey: 'C major',
    energy: 0.45,
    root: 48,
    bars: [[0, 4], [5, 4], [9, 3], [7, 4]],
    voice: 'chords',
    pattern: 'x.....x...x.....',
    price: '1500000',
    asset: 'USDC',
    fund: false,
    allowedFlags: 895,
    tags: ['keys', 'lofi', 'usdc', 'unfunded-test'],
    note: 'Intentionally unfunded classic Testnet payee with no USDC trustline to demonstrate fail-closed preflight refusal.',
  },
]

function renderWav(spec) {
  const step = 15 / spec.bpm
  const samples = new Float64Array(Math.round(rate * step * 16 * spec.bars.length))
  let seed = spec.bpm * 97 + spec.root * 13
  const noise = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2147483648 - 1
  const tone = (midi) => 440 * 2 ** ((midi - 69) / 12)
  const play = (at, duration, sound, attack = 0.004) => {
    const start = Math.round(at * step * rate)
    for (let i = 0; i < duration * rate && start + i < samples.length; i++) {
      const t = i / rate
      const env = Math.min(1, t / attack, (duration - t) / 0.04, (samples.length - start - i - 1) / (0.05 * rate))
      samples[start + i] += sound(t) * Math.max(0, env)
    }
  }

  spec.bars.forEach(([offset, third], bar) => {
    const chord = spec.root + offset
    let n = 0
    const intervals = [0, third, 7, 12, 7, third, 12, 7]
    for (let i = 0; i < 16; i++) {
      const at = bar * 16 + i + (spec.bpm === 86 && i % 2 ? 0.14 : 0)
      if (['kick', 'snare'].includes(spec.voice) && i % 2 === 0) {
        play(at, 0.11, (t) => 0.12 * noise() * Math.exp(-36 * t))
      }
      if (spec.pattern[i] !== 'x') continue
      const f = tone(chord + intervals[n++ % intervals.length])
      if (spec.voice === 'snare') {
        play(at, 0.28, (t) => (0.9 * noise() + 0.36 * sin(185 * t)) * Math.exp(-15 * t))
      } else if (spec.voice === 'kick') {
        play(at, 0.52, (t) => (sin(54 * t + 3.2 * (1 - Math.exp(-46 * t))) + 0.18 * noise() * Math.exp(-55 * t)) * Math.exp(-11 * t))
      } else if (spec.voice === 'taiko') {
        play(at, 0.72, (t) => (sin(84 * t + 2.8 * (1 - Math.exp(-42 * t))) + 0.22 * noise() * Math.exp(-38 * t)) * Math.exp(-6.5 * t))
      } else if (spec.voice === 'bass' || spec.voice === 'sub') {
        const p = tone(spec.voice === 'sub' ? chord - 12 : chord)
        play(at, 0.75, (t) => (sin(p * t) + 0.32 * sin(2 * p * t) + 0.14 * sin(3 * p * t)) * Math.exp(-(spec.voice === 'sub' ? 3.2 : 6.2) * t))
      } else if (spec.voice === 'chords') {
        for (const iv of [0, third, 7, 10]) {
          const p = tone(chord + iv + 12)
          play(at, 0.95, (t) => (sin(p * t + 0.16 * sin(2 * p * t)) + 0.28 * sin(3 * p * t)) * Math.exp(-4.2 * t), 0.012)
        }
      } else if (spec.voice === 'pad') {
        for (const iv of [0, third, 7, 12]) {
          const p = tone(chord + iv)
          play(at, step * 10, (t) => (sin(p * t) + 0.45 * sin(p * 1.0035 * t) + 0.18 * sin(2 * p * t)) * Math.exp(-0.55 * t), 0.28)
        }
      } else {
        const p = f * 2
        play(at, 1.8, (t) => (sin(p * t) + 0.4 * sin(p * 2.74 * t) * Math.exp(-5.5 * t)) * Math.exp(-2.1 * t), 0.008)
      }
    }
  })

  const wav = Buffer.alloc(44 + 2 * samples.length)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20)
  wav.writeUInt16LE(1, 22)
  wav.writeUInt32LE(rate, 24)
  wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32)
  wav.writeUInt16LE(16, 34)
  wav.write('data', 36)
  wav.writeUInt32LE(wav.length - 44, 40)
  const peak = samples.reduce((v, x) => Math.max(v, Math.abs(x)), 0)
  if (!peak) throw Error('Silent voice for ' + spec.title)
  samples.forEach((x, i) => wav.writeInt16LE(Math.round((10200 * x) / peak), 44 + i * 2))
  return wav
}

function loadKeypair(name) {
  const secret = execFileSync(stellarBin, ['keys', 'show', name, '--config-dir', configDir], { encoding: 'utf8' }).trim()
  return Keypair.fromSecret(secret)
}

function ensureKeypair(name) {
  try {
    return loadKeypair(name)
  } catch {
    const kp = Keypair.random()
    execFileSync(stellarBin, ['keys', 'add', name, '--secret-key', '--config-dir', configDir], {
      input: kp.secret() + '\n',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    return kp
  }
}

function loadPqSeed(name, create) {
  const path = join(configDir, `pq-${name}.hex`)
  if (existsSync(path)) {
    const seed = Buffer.from(readFileSync(path, 'utf8').trim(), 'hex')
    if (seed.length !== 32) throw Error(`Invalid PQ seed length in ${path}`)
    return seed
  }
  if (!create) throw Error(`Missing PQ seed ${path}; run with --setup-wallets first`)
  const seed = randomBytes(32)
  writeFileSync(path, seed.toString('hex') + '\n', { mode: 0o600 })
  return seed
}

async function ensureFundedAndTrustline(kp, { fund, needsUsdcTrustline }) {
  if (!fund) return { funded: false, usdcTrustline: false }
  let account
  try {
    account = await horizon.loadAccount(kp.publicKey())
  } catch (err) {
    if (err?.response?.status !== 404) throw err
    const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(kp.publicKey())}`)
    if (!res.ok) throw Error(`Friendbot failed for ${kp.publicKey()}: HTTP ${res.status}`)
    account = await horizon.loadAccount(kp.publicKey())
  }
  const hasUsdc = account.balances.some(
    (b) => b.asset_type !== 'native' && b.asset_code === 'USDC' && b.asset_issuer === USDC_ISSUER,
  )
  if (needsUsdcTrustline && !hasUsdc) {
    const tx = new TransactionBuilder(account, {
      fee: '1000',
      networkPassphrase: CATALOG.networkPassphrase,
    })
      .addOperation(Operation.changeTrust({ asset: usdcAsset }))
      .setTimeout(60)
      .build()
    tx.sign(kp)
    await horizon.submitTransaction(tx)
  }
  return { funded: true, usdcTrustline: Boolean(needsUsdcTrustline) }
}

function pqBindDigestHex(owner, keyIdHex, networkIdHex, contractId) {
  return createHash('sha256')
    .update(Buffer.concat([
      Buffer.from('StemProof/v4/pq_key_bind\0'),
      Buffer.from(networkIdHex, 'hex'),
      StrKey.decodeContract(contractId),
      StrKey.decodeEd25519PublicKey(owner),
      Buffer.from(keyIdHex, 'hex'),
    ]))
    .digest('hex')
}

// 1. Always render deterministic audio first.
for (const spec of SPECS) {
  writeFileSync(`fixtures/audio/${spec.file}.wav`, renderWav(spec))
}
console.log(`Rendered ${SPECS.length} v4 audio cues to fixtures/audio/`)
if (renderOnly) process.exit(0)

// 2. Optionally generate Testnet wallets, Friendbot-fund, add USDC trustlines, and create PQ seeds.
if (setupWallets) {
  const report = []
  for (const spec of SPECS) {
    const kp = ensureKeypair(spec.keyName)
    const state = await ensureFundedAndTrustline(kp, {
      fund: spec.fund !== false,
      needsUsdcTrustline: Boolean(spec.needsUsdcTrustline),
    })
    let pqKeyId = null
    if (spec.pq) {
      const seed = loadPqSeed(spec.keyName, true)
      const derived = JSON.parse(wasm.pqKeyFromSeed(seed))
      pqKeyId = derived.keyId
    }
    report.push({
      keyName: spec.keyName,
      title: spec.title,
      wallet: kp.publicKey(),
      funded: state.funded,
      usdcTrustline: state.usdcTrustline,
      ...(spec.muxId ? { muxAddress: encodeTreasury(CATALOG.checkout, spec.muxId), muxId: spec.muxId } : {}),
      ...(pqKeyId ? { pqKeyId } : {}),
    })
  }
  console.table(report)
  process.exit(0)
}

// 3. Sign all v4 grants directly against CATALOG (ARRANGEMENT_V4_SA) and verify every entry.
const signed = []
const sources = new Set()
for (const spec of SPECS) {
  const kp = loadKeypair(spec.keyName)
  const owner = kp.publicKey()
  const audio = readFileSync(`fixtures/audio/${spec.file}.wav`)
  const { digest } = JSON.parse(wasm.importRecording(audio))
  assert(!sources.has(digest), `Duplicate source digest for ${spec.title}`)
  sources.add(digest)

  let pqKeyId
  let pqSeed
  let pqPublicKey
  if (spec.pq) {
    pqSeed = loadPqSeed(spec.keyName, false)
    const derived = JSON.parse(wasm.pqKeyFromSeed(pqSeed))
    pqPublicKey = Buffer.from(derived.publicKey, 'hex')
    pqKeyId = derived.keyId
  }

  const assetId = spec.asset === 'USDC' ? TESTNET_USDC.contractId : CATALOG.nativeSac
  const payee = spec.muxId ? payoutTarget(CATALOG.checkout, spec.muxId).destination : owner
  const agreement =
    `Controlled testnet demonstration v4 catalog license. Original deterministic synthesis of a synthetic ${spec.voice} recording created for StemProof fixtures; no samples, external performers or third-party compositions. ` +
    `${spec.note} ` +
    `The holder of the signing musician key grants permission to publish "${spec.title}" by ${spec.artistName}` +
    (spec.allowedFlags & 128 ? ' for audition preview only until manually approved.' : ' under the signed rights and UTC window.')

  const grant = {
    networkId: CATALOG.networkId,
    checkout: CATALOG.checkout,
    nativeSac: CATALOG.nativeSac,
    asset: assetId,
    ...(pqKeyId ? { pqKeyId } : {}),
    musician: hex(kp.rawPublicKey()),
    payee,
    ...(spec.muxId ? { payeeMuxId: spec.muxId } : {}),
    source: digest,
    minPrice: spec.price,
    allowedFlags: spec.allowedFlags,
    useCode: 1,
    validFrom,
    validUntil,
    agreementDigest: hex(wasm.agreementDigest(agreement)),
  }

  const grantDigestBytes = wasm.licenseGrantDigest(enc(grant))
  const grantSignature = hex(kp.signMessage(Buffer.from('StemProof: publish stem\n' + hex(grantDigestBytes), 'utf8')))
  assert(wasm.verifyLicenseGrant(enc(grant), Buffer.from(grantSignature, 'hex')), `Invalid grant signature: ${spec.title}`)

  let pqProof
  if (pqSeed && pqPublicKey && pqKeyId) {
    const pqSig = wasm.pqSign(pqSeed, grantDigestBytes, new TextEncoder().encode(PQ_CTX_STANDING_GRANT))
    const bindDigest = pqBindDigestHex(owner, pqKeyId, grant.networkId, grant.checkout)
    const walletPqBindingSig = hex(kp.signMessage(Buffer.from(formatWalletPqBindText(bindDigest), 'utf8')))
    assert(
      wasm.verifyInlineLicenseGrant(enc(grant), pqPublicKey, Buffer.from(walletPqBindingSig, 'hex'), pqSig),
      `Invalid ML-DSA-44 inline proof: ${spec.title}`,
    )
    pqProof = {
      publicKey: hex(pqPublicKey),
      walletPqBindingSig,
      pqSig: hex(pqSig),
    }
  }

  const entry = {
    ...(spec.seeded === false ? { seeded: false } : {}),
    grant,
    ...(pqProof ? { pq: pqProof } : {}),
    agreement,
    grantSignature,
    title: spec.title,
    artistName: spec.artistName,
    genre: spec.genre,
    bpm: spec.bpm,
    musicalKey: spec.musicalKey,
    energy: spec.energy,
    tags: spec.tags,
    audio: `audio/${spec.file}.wav`,
  }
  const { audio: _audio, seeded: _seeded, ...metadata } = entry
  validateRecording(metadata, audio, CATALOG)
  signed.push(entry)
}

writeFileSync('fixtures/arrangement-catalog-v4.json', JSON.stringify(signed, null, 2) + '\n')
console.log(`Signed and verified ${signed.length} v4 catalog recordings into fixtures/arrangement-catalog-v4.json`)
