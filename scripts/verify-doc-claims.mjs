// Doc-to-chain claim verifier for README.md, DORAHACKS.md, and linked release evidence.
// Checks hashes, contract/account IDs, inline Horizon snippet, ledgers, fees, payouts,
// audio PCM digests, deployment pins, and CI workflow references against committed sources.
// Pass --online to also cross-check every transaction and contract pin against Testnet RPC/Horizon.
import { hash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const DEFAULT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const HORIZON_URL = 'https://horizon-testnet.stellar.org'
const SOROBAN_RPC_URL = 'https://soroban-testnet.stellar.org'
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const STROOPS_PER_XLM = 10_000_000n

function decodeBase32(str) {
  let bits = 0
  let value = 0
  const out = []
  for (const ch of str.replace(/=+$/, '').toUpperCase()) {
    const idx = BASE32_ALPHABET.indexOf(ch)
    if (idx === -1) throw new Error(`Invalid base32 character: ${ch}`)
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Uint8Array.from(out)
}

function crc16Xmodem(bytes) {
  let crc = 0
  for (const b of bytes) {
    crc ^= b << 8
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
    }
  }
  return crc
}

function decodeContractId(strKey) {
  const raw = decodeBase32(strKey)
  if (raw.length !== 35 || raw[0] !== (2 << 3)) {
    throw new Error(`Invalid Stellar contract StrKey: ${strKey}`)
  }
  const expectedCrc = raw[33] | (raw[34] << 8)
  if (crc16Xmodem(raw.subarray(0, 33)) !== expectedCrc) {
    throw new Error(`Checksum mismatch for contract ID: ${strKey}`)
  }
  return Buffer.from(raw.subarray(1, 33))
}

function xdrWords(...words) {
  const buf = Buffer.alloc(4 * words.length)
  words.forEach((w, i) => buf.writeUInt32BE(w, 4 * i))
  return buf
}

function formatXlm(stroopsBigInt) {
  const whole = stroopsBigInt / STROOPS_PER_XLM
  const frac = (stroopsBigInt % STROOPS_PER_XLM).toString().padStart(7, '0')
  return `${whole}.${frac}`
}

function formatWholeXlm(stroopsBigInt) {
  if (stroopsBigInt % STROOPS_PER_XLM !== 0n) {
    throw new Error(`Non-integer XLM amount: ${stroopsBigInt}`)
  }
  return String(stroopsBigInt / STROOPS_PER_XLM)
}

function normalizeDigits(str) {
  return str.replaceAll(',', '').trim()
}

function readWavPcmInfo(buf) {
  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('Invalid WAV header')
  }
  if (buf.toString('ascii', 36, 40) !== 'data') {
    throw new Error('Expected canonical 44-byte WAV header with data chunk at offset 36')
  }
  const channels = buf.readUInt16LE(22)
  const sampleRate = buf.readUInt32LE(24)
  const bitsPerSample = buf.readUInt16LE(34)
  const dataBytes = buf.readUInt32LE(40)
  const bytesPerFrame = channels * (bitsPerSample / 8)
  const frames = dataBytes / bytesPerFrame
  const pcm = buf.subarray(44, 44 + dataBytes)
  const domain = Buffer.from(channels === 1 ? 'StemProof/v2/mono48\0' : 'StemProof/v2/stereo48\0')
  const framesBe = Buffer.alloc(4)
  framesBe.writeUInt32BE(frames)
  return {
    channels,
    sampleRate,
    bitsPerSample,
    frames,
    pcmSha256: hash('sha256', pcm),
    masterDigest: hash('sha256', Buffer.concat([domain, framesBe, pcm])),
  }
}

function loadWorkflows(root) {
  const dir = resolve(root, '.github/workflows')
  const map = new Map()
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.yml') && !file.endsWith('.yaml')) continue
    const text = readFileSync(resolve(dir, file), 'utf8')
    const nameMatch = text.match(/^name:\s*(.+?)\s*$/m)
    map.set(file, {
      file,
      name: nameMatch ? nameMatch[1].replace(/^['"]|['"]$/g, '') : '',
      text,
    })
  }
  return map
}

function loadDeploymentTs(root) {
  const text = readFileSync(resolve(root, 'packages/stellar/src/deployment.ts'), 'utf8')
  const pick = (re, label) => {
    const m = text.match(re)
    if (!m) throw new Error(`Missing ${label} in packages/stellar/src/deployment.ts`)
    return m[1]
  }
  return {
    wasmHash: pick(/export const V4_UNIFIED_WASM = '([0-9a-f]{64})'/, 'V4_UNIFIED_WASM'),
    zkVkHash: pick(/export const COMPLIANCE_VK_HASH = '([0-9a-f]{64})'/, 'COMPLIANCE_VK_HASH'),
    checkout: pick(/export const ARRANGEMENT_V4 =[\s\S]*?checkout:\s*'([A-Z2-7]{56})'/, 'ARRANGEMENT_V4.checkout'),
    firstLedger: Number(pick(/export const ARRANGEMENT_V4 =[\s\S]*?firstLedger:\s*(\d+)/, 'ARRANGEMENT_V4.firstLedger')),
    epoch: pick(/export const ARRANGEMENT_V4 =[\s\S]*?epoch:\s*'([^']+)'/, 'ARRANGEMENT_V4.epoch'),
  }
}

function buildTruth(root) {
  const readText = (rel) => readFileSync(resolve(root, rel), 'utf8')
  const readJson = (rel) => JSON.parse(readText(rel))

  const v4 = readJson('fixtures/trust/v4-deployment.json')
  const v4Policy = readJson('fixtures/trust/v4-policy.json')
  const p26 = readJson('fixtures/trust/protocol-2026.json')
  const usdcOrder = readJson('fixtures/receipts/usdc/order.json')
  const orbit = readJson('fixtures/orbit/index.json')
  const orderA = readJson('fixtures/orbit/receipts/a/order.json')
  const orderB = readJson('fixtures/orbit/receipts/b/order.json')
  const pkg = readJson('package.json')
  const deployTs = loadDeploymentTs(root)
  const workflows = loadWorkflows(root)
  const vkBin = readFileSync(resolve(root, 'circuits/private-terms/plonk/vk.bin'))
  const vkBinSha256 = hash('sha256', vkBin)
  const wavA = readWavPcmInfo(readFileSync(resolve(root, 'fixtures/orbit/masters/a.wav')))
  const wavB = readWavPcmInfo(readFileSync(resolve(root, 'fixtures/orbit/masters/b.wav')))

  const txRecords = [
    { name: 'WASM upload', contract: v4.checkout, hash: v4.uploadTransactionHash, ledger: v4.uploadLedger, fee: String(v4.uploadFee) },
    { name: 'Checkout deployment', contract: v4.checkout, hash: v4.transactionHash, ledger: v4.ledger, fee: String(v4.fee) },
    { name: 'PLONK key registration', contract: v4.checkout, hash: v4.zkVkTransactionHash, ledger: v4.zkVkLedger, fee: String(v4.zkVkFee) },
    ...orbit.transactions.map((t) => ({ name: t.name, contract: v4.checkout, hash: t.hash, ledger: t.ledger, fee: String(t.fee) })),
    ...p26.transactions.map((t) => ({ name: t.name, contract: t.contract, hash: t.hash, ledger: t.ledger, fee: String(t.fee) })),
  ]
  const txByHash = new Map(txRecords.map((t) => [t.hash, t]))
  const txByName = new Map(txRecords.map((t) => [t.name, t]))

  const orderItemsA = orderA.purchase.items.map((item) => ({
    slot: item.slot,
    payee: item.payee,
    stroops: BigInt(item.price),
  }))
  const orderItemsB = orderB.purchase.items.map((item) => ({
    slot: item.slot,
    payee: item.payee,
    stroops: BigInt(item.price),
  }))
  const totalStroopsA = orderItemsA.reduce((sum, x) => sum + x.stroops, 0n)
  const totalStroopsB = orderItemsB.reduce((sum, x) => sum + x.stroops, 0n)

  const knownHashes = new Set([
    ...txRecords.map((t) => t.hash),
    v4.wasmHash,
    v4.zkVkHash,
    p26.smartAccount.wasmHash,
    p26.cap87RegisteredKeyId,
    p26.cap87InlineKeyId,
    wavA.pcmSha256,
    wavB.pcmSha256,
    wavA.masterDigest,
    wavB.masterDigest,
    orderA.purchase.orderId,
    orderB.purchase.orderId,
    ...orderA.purchase.items.flatMap((x) => [x.source, x.terms, x.agreementDigest]),
    ...orderB.purchase.items.flatMap((x) => [x.source, x.terms, x.agreementDigest]),
  ])
  const knownContracts = new Set([
    v4.checkout,
    v4.nativeSac,
    ...v4.allowedAssets,
    ...v4.confidentialAssets,
    p26.smartAccount.contract,
    p26.usdcAssetsContract,
  ])
  const knownAccounts = new Set([
    ...orderItemsA.map((x) => x.payee),
    ...orderItemsB.map((x) => x.payee),
    orderA.purchase.payer,
    orderB.purchase.payer,
    p26.cap71Payee,
    p26.cap87RegisteredPayee,
    p26.cap87InlinePayee,
    ...orbit.transactions.map((t) => t.source).filter(Boolean),
    ...(v4.fleetAdmin?.council ?? []),
  ])
  const knownFees = new Set(txRecords.map((t) => t.fee))

  const expectedContractParamHex = Buffer.concat([xdrWords(18, 1), decodeContractId(v4.checkout)]).toString('hex')
  const expectedMethodParamHex = Buffer.concat([xdrWords(15, 11), Buffer.from('checkout_v4'), Buffer.of(0)]).toString('hex')
  const expectedWantPayouts = orderItemsA
    .map((x) => `${formatXlm(x.stroops)} ${x.payee}`)
    .sort()

  return {
    v4,
    v4Policy,
    usdcOrder,
    orbit,
    orderA,
    orderB,
    orderItemsA,
    orderItemsB,
    totalStroopsA,
    totalStroopsB,
    pkg,
    deployTs,
    workflows,
    vkBinSha256,
    wavA,
    wavB,
    txRecords,
    txByHash,
    txByName,
    knownHashes,
    knownContracts,
    knownAccounts,
    knownFees,
    expectedContractParamHex,
    expectedMethodParamHex,
    expectedWantPayouts,
  }
}

export function verifyDocClaims(root = DEFAULT_ROOT) {
  const errors = []
  const checks = []
  const fail = (scope, msg) => errors.push(`[${scope}] ${msg}`)
  const pass = (scope, msg) => checks.push({ scope, msg })

  const truth = buildTruth(root)
  const readText = (rel) => readFileSync(resolve(root, rel), 'utf8')

  // 1. Cross-source consistency before parsing markdown docs.
  if (truth.deployTs.checkout !== truth.v4.checkout) {
    fail('truth', `deployment.ts checkout ${truth.deployTs.checkout} != v4-deployment.json ${truth.v4.checkout}`)
  }
  if (truth.deployTs.wasmHash !== truth.v4.wasmHash) {
    fail('truth', `deployment.ts wasmHash ${truth.deployTs.wasmHash} != v4-deployment.json ${truth.v4.wasmHash}`)
  }
  if (truth.deployTs.zkVkHash !== truth.v4.zkVkHash || truth.vkBinSha256 !== truth.v4.zkVkHash) {
    fail('truth', `PLONK VK hash mismatch across deployment.ts, v4-deployment.json, and vk.bin`)
  }
  if (truth.deployTs.firstLedger !== truth.v4.ledger) {
    fail('truth', `deployment.ts firstLedger ${truth.deployTs.firstLedger} != v4-deployment.json ${truth.v4.ledger}`)
  }
  if (truth.v4Policy.checkout !== truth.v4.checkout || truth.v4Policy.deploymentWasmHash !== truth.v4.wasmHash) {
    fail('truth', 'v4-policy.json does not match v4-deployment.json')
  }
  if (truth.v4Policy.zkVerifyingKeys?.[0] !== truth.v4.zkVkHash) {
    fail('truth', 'v4-policy.json zkVerifyingKeys[0] does not match v4-deployment.json zkVkHash')
  }
  if (truth.orderA.transactionHash !== truth.txByName.get('Spring')?.hash) {
    fail('truth', 'receipts/a/order.json transactionHash does not match orbit/index.json Spring')
  }
  if (truth.orderB.transactionHash !== truth.txByName.get('Winter')?.hash) {
    fail('truth', 'receipts/b/order.json transactionHash does not match orbit/index.json Winter')
  }
  if (truth.usdcOrder.txHash !== truth.txByName.get('CAP-84 muxed USDC split')?.hash) {
    fail('truth', 'receipts/usdc/order.json txHash does not match protocol-2026.json CAP-84')
  }
  if (truth.wavA.pcmSha256 !== truth.wavB.pcmSha256) {
    fail('truth', 'Master A and Master B PCM SHA-256 digests differ')
  }
  pass('truth', `cross-checked ${truth.txRecords.length} Testnet tx records, deployment pins, VK binary, orders, and WAV PCM`)

  function checkCommonDoc(docName, text) {
    // 2. Every full 64-hex digest must match an authoritative artifact/tx/pin.
    const hexes = [...new Set(text.match(/\b[0-9a-f]{64}\b/g) ?? [])]
    for (const h of hexes) {
      if (!truth.knownHashes.has(h)) {
        fail(docName, `unrecognized 64-hex hash: ${h}`)
      }
    }
    pass(docName, `all ${hexes.length} full 64-hex hashes match authoritative records`)

    // 3. Every shortened ellipsis hex prefix (e.g. `9de9342233ec…` or `4ed0eae9…`).
    const shortHexes = [...new Set([...text.matchAll(/\b([0-9a-f]{7,63})(?:…|\.{3})/g)].map((m) => m[1]))]
    for (const prefix of shortHexes) {
      if (![...truth.knownHashes].some((full) => full.startsWith(prefix))) {
        fail(docName, `unrecognized truncated hex prefix: ${prefix}...`)
      }
    }

    // 4. Every full Contract ID (C...) and Account ID (G...), plus truncated C-keys.
    const cKeys = [...new Set(text.match(/\bC[A-Z2-7]{55}\b/g) ?? [])]
    for (const c of cKeys) {
      if (!truth.knownContracts.has(c)) {
        fail(docName, `unrecognized contract ID: ${c}`)
      }
    }
    if (!cKeys.includes(truth.v4.checkout)) {
      fail(docName, `missing active checkout contract ID ${truth.v4.checkout}`)
    }
    const shortCKeys = [...new Set([...text.matchAll(/\b(C[A-Z2-7]{7,54})(?:…|\.{3})/g)].map((m) => m[1]))]
    for (const prefix of shortCKeys) {
      if (![...truth.knownContracts].some((full) => full.startsWith(prefix))) {
        fail(docName, `unrecognized truncated contract ID: ${prefix}...`)
      }
    }
    const gKeys = [...new Set(text.match(/\bG[A-Z2-7]{55}\b/g) ?? [])]
    for (const g of gKeys) {
      if (!truth.knownAccounts.has(g)) {
        fail(docName, `unrecognized account ID: ${g}`)
      }
    }
    pass(docName, `${cKeys.length} contract ID(s) and ${gKeys.length} account ID(s) verified`)

    // 5. Every inline 5-second Horizon verifier snippet claim (contract ScVal, method ScVal, payouts, tx hashes).
    if (text.includes('horizon-testnet.stellar.org/transactions/')) {
      const cMatch = text.match(/const c='([0-9a-f]+)'/)
      if (!cMatch || cMatch[1] !== truth.expectedContractParamHex) {
        fail(docName, `inline verifier contract ScVal mismatch (expected ${truth.expectedContractParamHex})`)
      }
      const mMatch = text.match(/m='([0-9a-f]+)'/)
      if (!mMatch || mMatch[1] !== truth.expectedMethodParamHex) {
        fail(docName, `inline verifier method ScVal mismatch (expected ${truth.expectedMethodParamHex})`)
      }
      const wantMatch = text.match(/want=\[([^\]]+)\]/)
      if (!wantMatch) {
        fail(docName, 'inline verifier missing want=[...] payouts array')
      } else {
        const parsedWant = [...wantMatch[1].matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()
        if (JSON.stringify(parsedWant) !== JSON.stringify(truth.expectedWantPayouts)) {
          fail(docName, `inline verifier want payouts drift: got ${JSON.stringify(parsedWant)}, expected ${JSON.stringify(truth.expectedWantPayouts)}`)
        }
      }
      for (const [label, txName] of [['Spring (Master A)', 'Spring'], ['Winter (Master B)', 'Winter']]) {
        const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        const re = new RegExp(`\\['${escaped}','([0-9a-f]{64})'\\]`)
        const hit = text.match(re)
        const expected = truth.txByName.get(txName)?.hash
        if (!hit || hit[1] !== expected) {
          fail(docName, `inline verifier tx hash mismatch for ${label}: got ${hit?.[1] ?? 'missing'}, expected ${expected}`)
        }
      }
      pass(docName, 'inline Horizon verifier snippet matches ScVal encoding, payouts, and tx hashes')
    } else {
      fail(docName, 'missing inline Horizon verifier snippet')
    }

    // 6. Every ledger claim paired with a Stellar Expert tx URL.
    const ledgerLinkRe = /\[Ledger\s+([\d,]+)\]\(https:\/\/stellar\.expert\/explorer\/testnet\/tx\/([0-9a-f]{64})\)/g
    const ledgerLinks = [...text.matchAll(ledgerLinkRe)]
    for (const [, ledgerRaw, txHash] of ledgerLinks) {
      const ledger = Number(normalizeDigits(ledgerRaw))
      const rec = truth.txByHash.get(txHash)
      if (!rec) {
        fail(docName, `Ledger ${ledger} linked to unknown tx ${txHash}`)
      } else if (rec.ledger !== ledger) {
        fail(docName, `Ledger drift for ${rec.name} (${txHash.slice(0, 12)}...): doc says ${ledger}, expected ${rec.ledger}`)
      }
    }
    if (ledgerLinks.length > 0) {
      pass(docName, `all ${ledgerLinks.length} linked Ledger claims match transaction records`)
    }

    // 7. Every explicit "<amount> stroops" fee mention must match a recorded tx fee.
    for (const [, feeRaw] of text.matchAll(/\b([\d,]+)\s+stroops\b/gi)) {
      const fee = normalizeDigits(feeRaw)
      if (!truth.knownFees.has(fee)) {
        fail(docName, `fee claim ${feeRaw} stroops does not match any recorded Testnet fee`)
      }
    }

    // 8. Every CI / GitHub Actions workflow reference must exist and match workflow name.
    const wfLinkRe = /\[([^\]]+)\]\((?:https:\/\/github\.com\/zaikaman\/StemProof\/)?actions\/workflows\/([a-z0-9._-]+\.yml)\)/gi
    const wfLinks = [...text.matchAll(wfLinkRe)]
    if (wfLinks.length === 0) {
      fail(docName, 'expected at least one GitHub Actions workflow claim/link')
    }
    for (const [, label, file] of wfLinks) {
      const wf = truth.workflows.get(file)
      if (!wf) {
        fail(docName, `workflow link references missing file .github/workflows/${file}`)
        continue
      }
      const cleanLabel = label.trim()
      if (cleanLabel !== 'CI' && cleanLabel !== 'GitHub Actions' && cleanLabel !== wf.name) {
        fail(docName, `workflow link label "${cleanLabel}" does not match .github/workflows/${file} name "${wf.name}"`)
      }
    }
    pass(docName, `all ${wfLinks.length} CI workflow link(s) exist and match workflow names`)

    // 9. Node / pnpm toolchain version claims match package.json.
    const expectedPnpm = truth.pkg.packageManager?.replace(/^pnpm@/, '')
    if (expectedPnpm && !text.includes(`pnpm ${expectedPnpm}`)) {
      fail(docName, `missing or drifted pnpm version claim (expected "pnpm ${expectedPnpm}")`)
    }
    const expectedNodeFull = truth.pkg.engines?.node?.replace(/^>=/, '')
    const expectedNodeShort = expectedNodeFull?.replace(/\.0$/, '')
    if (
      expectedNodeFull &&
      !text.includes(`Node.js ${expectedNodeFull}+`) &&
      !text.includes(`Node.js ${expectedNodeShort}+`)
    ) {
      fail(docName, `missing or drifted Node.js version claim (expected "Node.js ${expectedNodeShort}+")`)
    }
    pass(docName, `toolchain claims match package.json (Node.js ${expectedNodeShort}+, pnpm ${expectedPnpm})`)
  }

  // Verify README.md
  const readme = readText('README.md')
  checkCommonDoc('README.md', readme)

  // README release table maps each named purchase to exact contract, ledger + tx hash.
  const expectedReadmeRows = [
    ['Spring · Master A', 'Spring'],
    ['Winter · Master B', 'Winter'],
    ['Spring · PLONK', 'Spring PLONK'],
    ['Winter · PLONK', 'Winter PLONK'],
    ['CAP-71 · Smart-account delegate', 'CAP-71 delegated checkout'],
    ['CAP-84 · Muxed USDC split', 'CAP-84 muxed USDC split'],
    ['CAP-87 · Hybrid Ed25519 + ML-DSA-44', 'CAP-87 hybrid checkout'],
  ]
  for (const [docLabel, txName] of expectedReadmeRows) {
    const rec = truth.txByName.get(txName)
    const escaped = docLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`\\|\\s*${escaped}\\s*\\|\\s*\`(C[A-Z2-7]{6,8})(?:…|\\.\\.\\.)\`\\s*\\|\\s*\\[Ledger\\s+(\\d+)\\]\\(https://stellar\\.expert/explorer/testnet/tx/([0-9a-f]{64})\\)`)
    const m = readme.match(re)
    if (!m) {
      fail('README.md', `missing release table row for "${docLabel}"`)
    } else if (!rec.contract.startsWith(m[1]) || Number(m[2]) !== rec.ledger || m[3] !== rec.hash) {
      fail('README.md', `row "${docLabel}" drift: got contract=${m[1]} ledger=${m[2]} hash=${m[3]}, expected contract=${rec.contract.slice(0, 8)} ledger=${rec.ledger} hash=${rec.hash}`)
    }
  }
  pass('README.md', `all ${expectedReadmeRows.length} release evidence rows match contract, ledger and tx hash`)

  // README payout claims: drums 2, bass 3, keys 4, total 9 XLM.
  const [p0, p1, p2] = truth.orderItemsA.map((x) => formatWholeXlm(x.stroops))
  const totalXlm = formatWholeXlm(truth.totalStroopsA)
  if (!readme.includes(`drums **${p0}**, bass **${p1}** and keys **${p2} Testnet XLM**`)) {
    fail('README.md', `Spring payout prose drift (expected drums **${p0}**, bass **${p1}** and keys **${p2} Testnet XLM**)`)
  }
  if (!readme.includes(`totaling ${totalXlm} Testnet XLM`)) {
    fail('README.md', `Spring total payout prose drift (expected totaling ${totalXlm} Testnet XLM)`)
  }
  pass('README.md', `payout claims verified (${p0} + ${p1} + ${p2} = ${totalXlm} Testnet XLM)`)

  // README audio PCM claims: 720,000 stereo frames at 48 kHz + matching SHA-256.
  const expectedFramesFormatted = truth.wavA.frames.toLocaleString('en-US')
  const expectedRateKhz = truth.wavA.sampleRate / 1000
  if (!readme.includes(`${expectedFramesFormatted} stereo frames at ${expectedRateKhz} kHz`)) {
    fail('README.md', `audio frame/rate claim drift (expected ${expectedFramesFormatted} stereo frames at ${expectedRateKhz} kHz)`)
  }
  if (!readme.includes(`\`${truth.wavA.pcmSha256}\``)) {
    fail('README.md', `PCM SHA-256 claim missing or drifted (expected ${truth.wavA.pcmSha256})`)
  }
  pass('README.md', `audio PCM claims verified (${expectedFramesFormatted} frames @ ${expectedRateKhz} kHz, sha256=${truth.wavA.pcmSha256.slice(0, 12)}...)`)

  // Verify DORAHACKS.md
  const dorahacks = readText('DORAHACKS.md')
  checkCommonDoc('DORAHACKS.md', dorahacks)

  const expectedDoraRows = [
    ['Master A · Spring', 'Spring'],
    ['Master B · Winter', 'Winter'],
    ['Spring private license (PLONK)', 'Spring PLONK'],
    ['Winter private license (PLONK)', 'Winter PLONK'],
    ['CAP-71 · Passkey smart account', 'CAP-71 delegated checkout'],
    ['CAP-84 · Muxed USDC split', 'CAP-84 muxed USDC split'],
    ['CAP-87 · Hybrid Ed25519 + ML-DSA-44', 'CAP-87 hybrid checkout'],
  ]
  for (const [docLabel, txName] of expectedDoraRows) {
    const rec = truth.txByName.get(txName)
    const escaped = docLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`\\|\\s*${escaped}\\s*\\|\\s*\`(C[A-Z2-7]{6,8})(?:…|\\.\\.\\.)\`\\s*\\|\\s*\\[([0-9a-f]{12})(?:…|\\.\\.\\.)\\]\\(https://stellar\\.expert/explorer/testnet/tx/([0-9a-f]{64})\\)`)
    const m = dorahacks.match(re)
    if (!m) {
      fail('DORAHACKS.md', `missing Testnet evidence row for "${docLabel}"`)
    } else if (!rec.contract.startsWith(m[1]) || m[3] !== rec.hash || !rec.hash.startsWith(m[2])) {
      fail('DORAHACKS.md', `row "${docLabel}" drift: got contract=${m[1]} prefix=${m[2]} hash=${m[3]}, expected hash=${rec.hash}`)
    }
  }
  pass('DORAHACKS.md', `all ${expectedDoraRows.length} Testnet evidence rows match contract, full hashes and display prefixes`)

  if (!dorahacks.includes(`**${p0} + ${p1} + ${p2} Testnet XLM**`)) {
    fail('DORAHACKS.md', `payout split prose drift (expected **${p0} + ${p1} + ${p2} Testnet XLM**)`)
  }
  pass('DORAHACKS.md', `payout split claim verified (${p0} + ${p1} + ${p2} Testnet XLM)`)

  // Verify linked release docs referenced by README.md and DORAHACKS.md.
  const txDoc = readText('docs/release/transactions.md')
  const txTableRows = [...txDoc.matchAll(/^\|\s*([^|]+?)\s*\|\s*`(C[A-Z2-7]{6,8})(?:…|\.\.\.)`\s*\|\s*(\d+)\s*\|\s*(\d+)\s*\|\s*\[([0-9a-f]{64})\]\(https:\/\/stellar\.expert\/explorer\/testnet\/tx\/([0-9a-f]{64})\)\s*\|$/gm)]
  if (txTableRows.length !== truth.txRecords.length) {
    fail('docs/release/transactions.md', `expected ${truth.txRecords.length} transaction rows, found ${txTableRows.length}`)
  }
  const seenActions = new Set()
  for (const [, actionRaw, contractPrefix, ledgerStr, feeStr, linkText, linkHash] of txTableRows) {
    const action = actionRaw.replaceAll('`', '').trim()
    if (linkText !== linkHash) {
      fail('docs/release/transactions.md', `link text/hash mismatch for "${action}"`)
    }
    const rec = truth.txByName.get(action)
    if (!rec) {
      fail('docs/release/transactions.md', `unexpected action row "${action}"`)
      continue
    }
    seenActions.add(action)
    if (!rec.contract.startsWith(contractPrefix) || rec.hash !== linkHash || rec.ledger !== Number(ledgerStr) || rec.fee !== feeStr) {
      fail('docs/release/transactions.md', `row "${action}" drift: doc=(contract=${contractPrefix}, ledger=${ledgerStr}, fee=${feeStr}, hash=${linkHash}), expected=(contract=${rec.contract.slice(0, 8)}, ledger=${rec.ledger}, fee=${rec.fee}, hash=${rec.hash})`)
    }
  }
  for (const rec of truth.txRecords) {
    if (!seenActions.has(rec.name)) {
      fail('docs/release/transactions.md', `missing row for "${rec.name}"`)
    }
  }
  pass('docs/release/transactions.md', `all ${txTableRows.length} rows match authoritative hash, ledger, and fee in stroops`)

  const deployDoc = readText('docs/release/deployments.md')
  for (const [label, expected] of [
    ['Contract creation ledger', String(truth.v4.ledger)],
    ['Optimized WASM SHA-256', `\`${truth.v4.wasmHash}\``],
    ['Registered PLONK verification key SHA-256', `\`${truth.v4.zkVkHash}\``],
    ['Registration ledger', String(truth.v4.zkVkLedger)],
  ]) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp(`\\|\\s*${escaped}\\s*\\|\\s*([^|]+?)\\s*\\|`)
    const m = deployDoc.match(re)
    if (!m || m[1].trim() !== expected) {
      fail('docs/release/deployments.md', `property "${label}" drift: got "${m?.[1]?.trim() ?? 'missing'}", expected "${expected}"`)
    }
  }
  if (!deployDoc.includes(truth.v4.checkout)) {
    fail('docs/release/deployments.md', `missing contract ID ${truth.v4.checkout}`)
  }
  pass('docs/release/deployments.md', 'contract ID, ledgers, WASM SHA-256, and PLONK VK SHA-256 verified')

  const springDoc = readText('docs/release/spring-trace.md')
  const springRec = truth.txByName.get('Spring')
  if (!springDoc.includes(`/tx/${springRec.hash}) at ledger ${springRec.ledger}`)) {
    fail('docs/release/spring-trace.md', `Spring tx/ledger drift (expected ${springRec.hash} at ledger ${springRec.ledger})`)
  }
  if (!springDoc.includes(truth.v4.checkout)) {
    fail('docs/release/spring-trace.md', `missing contract ID ${truth.v4.checkout}`)
  }
  const expectedSpringFeeFormatted = Number(springRec.fee).toLocaleString('en-US')
  if (!springDoc.includes(`${expectedSpringFeeFormatted} stroops`)) {
    fail('docs/release/spring-trace.md', `Spring fee claim drift (expected ${expectedSpringFeeFormatted} stroops)`)
  }
  if (!springDoc.includes(`totals ${totalXlm} Testnet XLM`)) {
    fail('docs/release/spring-trace.md', `Spring total XLM drift (expected totals ${totalXlm} Testnet XLM)`)
  }
  const slotNames = ['Drums', 'Bass', 'Keys']
  for (let i = 0; i < 3; i++) {
    const item = truth.orderItemsA[i]
    const re = new RegExp(`\\|\\s*${slotNames[i]}\\s*\\|\\s*\`(${item.payee})\`\\s*\\|\\s*${formatWholeXlm(item.stroops)}\\s*\\|`)
    if (!re.test(springDoc)) {
      fail('docs/release/spring-trace.md', `slot ${slotNames[i]} payout row drift (expected ${item.payee} / ${formatWholeXlm(item.stroops)} XLM)`)
    }
  }
  pass('docs/release/spring-trace.md', `Spring tx, ledger, fee (${expectedSpringFeeFormatted} stroops), 3 payouts, and total verified`)

  // Verify demo/SHA256SUMS matches GitHub release note expectations where present.
  const demoSumsPath = resolve(root, 'demo/SHA256SUMS')
  if (existsSync(demoSumsPath)) {
    const demoSums = readFileSync(demoSumsPath, 'utf8').trim().split(/\r?\n/)
    if (!demoSums.some((line) => /^[0-9a-f]{64}  browser\.json\.gz$/.test(line))) {
      fail('demo/SHA256SUMS', 'missing valid SHA-256 line for browser.json.gz')
    }
    pass('demo/SHA256SUMS', 'browser.json.gz checksum entry present and well-formed')
  }

  return { ok: errors.length === 0, checks, errors, truth }
}

async function fetchJson(url, init) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`)
  return res.json()
}

async function verifyOnline(truth) {
  const errors = []
  const contractBytes = decodeContractId(truth.v4.checkout)
  const keyXdr = Buffer.concat([xdrWords(6, 1), contractBytes, xdrWords(20), xdrWords(1)]).toString('base64')
  const rpc = await fetchJson(SOROBAN_RPC_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getLedgerEntries', params: { keys: [keyXdr] } }),
  })
  const instance = rpc.result?.entries?.[0]?.xdr
  if (!instance) {
    errors.push(`[online] Contract ${truth.v4.checkout} not found on Soroban RPC`)
  } else {
    const buf = Buffer.from(instance, 'base64')
    const liveWasmHash = buf.subarray(60, 92).toString('hex')
    if (liveWasmHash !== truth.v4.wasmHash) {
      errors.push(`[online] live WASM hash ${liveWasmHash} != documented ${truth.v4.wasmHash}`)
    }
  }
  for (const rec of truth.txRecords) {
    const tx = await fetchJson(`${HORIZON_URL}/transactions/${rec.hash}`)
    if (tx.successful !== true) errors.push(`[online] ${rec.name} not successful`)
    if (tx.ledger !== rec.ledger) errors.push(`[online] ${rec.name} ledger ${tx.ledger} != documented ${rec.ledger}`)
    if (tx.fee_charged !== rec.fee) errors.push(`[online] ${rec.name} fee ${tx.fee_charged} != documented ${rec.fee}`)
    if (rec.name === 'Spring' || rec.name === 'Winter') {
      const ops = await fetchJson(`${HORIZON_URL}/transactions/${rec.hash}/operations?limit=5`)
      const op = ops._embedded?.records?.[0]
      const transfers = (op?.asset_balance_changes ?? [])
        .filter((c) => c.type === 'transfer' && c.asset_type === 'native')
        .map((c) => `${c.amount} ${c.to}`)
        .sort()
      if (JSON.stringify(transfers) !== JSON.stringify(truth.expectedWantPayouts)) {
        errors.push(`[online] ${rec.name} payouts ${JSON.stringify(transfers)} != documented ${JSON.stringify(truth.expectedWantPayouts)}`)
      }
    }
  }
  return errors
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const online = process.argv.includes('--online')
  const result = verifyDocClaims(DEFAULT_ROOT)
  for (const c of result.checks) {
    console.log(`PASS [${c.scope}] ${c.msg}`)
  }
  let allErrors = [...result.errors]
  if (online && result.ok) {
    const onlineErrors = await verifyOnline(result.truth)
    if (onlineErrors.length === 0) {
      console.log(`PASS [online] verified live contract WASM and all ${result.truth.txRecords.length} Testnet transactions`)
    }
    allErrors = allErrors.concat(onlineErrors)
  }
  if (allErrors.length > 0) {
    for (const err of allErrors) console.error(`FAIL ${err}`)
    console.error(`\nDoc-to-chain verification failed: ${allErrors.length} error(s)`)
    process.exitCode = 1
  } else {
    console.log(`\nDoc-to-chain verification passed: ${result.checks.length} check group(s)${online ? ' + live Testnet' : ''}`)
  }
}
