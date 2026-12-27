// Operator-only Testnet interruption rehearsal (R7 / Gate A).
// Generates and funds fresh dedicated Testnet accounts via Friendbot, uses
// disposable PostgreSQL and temp storage, and never touches .env or production DB.
//
// Usage:
//   $env:STEMPROOF_TEST_WALLET_APPROVED='yes'
//   $env:STEMPROOF_FRESH_KEYS='confirmed'
//   node apps/workspace-service/test/recovery.live.mjs <run-name>

import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from '@playwright/test'
import { setTimeout as wait } from 'node:timers/promises'
import postgres from 'postgres'
import { Transaction, Keypair, Networks } from '@stellar/stellar-sdk'
import * as wasm from '../../../generated/stemproof.js'
import { CATALOG as net } from '../../../packages/stellar/src/deployment.ts'
import { assertActive, checkNetwork, rpcServer } from '../../../packages/stellar/src/network.ts'
import { buildChallengeMessage, EMPTY_PAYLOAD_DIGEST } from '../src/authNonce.ts'
import { simulate, broadcast, checkFunding } from '../../../packages/stellar/src/simulate.ts'
import { inspect } from '../../../packages/stellar/src/inspect.ts'
import { lookup, paymentSummary } from '../../../packages/stellar/src/lookup.ts'
import { catalog } from '../src/catalog.ts'
import { hostedReceipts } from '../src/hostedReceipts.ts'
import { startDisposablePostgres, createTempStorage } from './pg-harness.ts'

const run = process.argv[2] ?? ''
if (!/^[a-zA-Z0-9-]{1,48}$/.test(run)) {
  throw new Error('Supply a unique run name: node apps/workspace-service/test/recovery.live.mjs <run-name>')
}
if (process.env.STEMPROOF_TEST_WALLET_APPROVED !== 'yes' || process.env.STEMPROOF_FRESH_KEYS !== 'confirmed') {
  throw new Error('Set STEMPROOF_TEST_WALLET_APPROVED=yes and STEMPROOF_FRESH_KEYS=confirmed for controlled Testnet rehearsal.')
}
assert.equal(net.networkPassphrase, Networks.TESTNET)
assertActive(net)
await checkNetwork(rpcServer(net), net)

wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
process.env.REVIEW_SIGNING_SEED = randomBytes(32).toString('hex')
if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
  process.env.EXNODE_PATH ??= join(process.env.LOCALAPPDATA, 'StemProof/tools/bin/exnode.exe')
}

const hex = (b) => Buffer.from(b).toString('hex')
const enc = (o) => Buffer.from(JSON.stringify(o))
const random = () => hex(randomBytes(32))
const signMessage = (pair, action, digestBytes) =>
  hex(
    pair.sign(
      createHash('sha256')
        .update('Stellar Signed Message:\nStemProof: ' + action + '\n' + hex(digestBytes))
        .digest(),
    ),
  )

async function fundViaFriendbot(account) {
  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await fetch('https://friendbot.stellar.org/?addr=' + encodeURIComponent(account), {
      signal: AbortSignal.timeout(20_000),
    })
    if (res.ok) return
    if (res.status !== 429 && res.status < 500) {
      throw new Error(`Friendbot rejected ${account}: HTTP ${res.status} ${await res.text()}`)
    }
    await wait(1500 * attempt)
  }
  throw new Error(`Friendbot failed after 5 attempts for ${account}`)
}

function packSources(sources) {
  const size = sources.reduce((sum, s) => sum + s.pcm.length, 0)
  const packed = new Uint8Array(1 + size + 5 * sources.length)
  const view = new DataView(packed.buffer)
  packed[0] = sources.length
  let offset = 1
  for (const s of sources) {
    packed[offset++] = s.channels
    view.setUint32(offset, s.pcm.length, true)
    packed.set(s.pcm, offset + 4)
    offset += 4 + s.pcm.length
  }
  return packed
}

function encodeRecipe(sources, unity) {
  const frames = Math.max(...sources.map((s) => s.frames))
  const recipe = new Uint8Array(10 + 7 * sources.length + 14 * sources.length)
  const view = new DataView(recipe.buffer)
  recipe[0] = 2
  view.setUint32(2, frames)
  recipe[6] = sources.length
  recipe[7] = sources.length
  view.setUint16(8, sources.length)
  let offset = 10
  for (let i = 0; i < sources.length; i++) {
    view.setUint32(offset, unity)
    view.setInt16(offset + 4, 0)
    recipe[offset + 6] = 0
    offset += 7
  }
  for (let i = 0; i < sources.length; i++) {
    recipe[offset++] = i
    recipe[offset++] = i
    for (const n of [0, sources[i].frames, 0]) {
      view.setUint32(offset, n)
      offset += 4
    }
  }
  return recipe
}

const pg = await startDisposablePostgres()
const storage = await createTempStorage()
const origin = 'http://127.0.0.1:5173'
const webhookDest = createHash('sha256').update('https://rehearsal.invalid/webhook').digest('hex')
const sql = postgres({
  host: '127.0.0.1',
  port: pg.port,
  username: 'postgres',
  password: pg.password,
  database: 'postgres',
  max: 4,
  idle_timeout: 5,
  connect_timeout: 5,
  onnotice: () => {},
  connection: { 'stemproof.webhook': webhookDest },
})
let collectorAbort = new AbortController()

try {
  await pg.applySchemas(sql)
  const app = catalog(sql, storage, origin, net, { signal: AbortSignal.timeout(900_000), agentCatalog: false })
  const caps = await (await app.request('/api/v2/capabilities')).json()
  assert.equal(caps.activeEpoch, net.epoch)
  assert.equal(caps.checkoutContract, net.checkout)
  assert.equal(caps.wasmHash, net.deploymentWasmHash)
  assert.equal(caps.readiness.checkout, true)
  const trustResp = await (await app.request('/api/v2/trust')).json()
  const policyBytes = enc(trustResp.policy)
  const validatorsBytes = readFileSync('fixtures/trust/validators.toml')
  assert.equal(createHash('sha256').update(policyBytes).digest('hex'), caps.policyFingerprint.policySha256)
  assert.equal(createHash('sha256').update(validatorsBytes).digest('hex'), caps.policyFingerprint.validatorSha256)

  // Phase 1: Start then stop collector before signing and verify readiness rejects sending.
  const stoppedCollector = await hostedReceipts(sql, origin, collectorAbort.signal, {
    profile: net.epoch,
    checkout: net.checkout,
  })
  collectorAbort.abort()
  const stoppedReady = await stoppedCollector.request('/v1/receipts/' + net.epoch + '/ready')
  assert.equal(stoppedReady.status, 503, 'Stopped collector must report 503 before signing')
  const refused = await stoppedCollector.request('/v1/receipts/' + net.epoch + '/' + random(), { method: 'PUT' })
  assert.equal(refused.status, 503)
  assert.equal((await sql`select 1 from receipt_jobs`).length, 0)
  console.log('R7 phase 1 passed: stopped collector returns 503 before signing (0 sends).')

  // Phase 2: Generate & fund fresh dedicated Testnet accounts via Friendbot.
  const payer = Keypair.random()
  const musicians = [Keypair.random(), Keypair.random(), Keypair.random()]
  console.log('R7 funding 4 fresh Testnet accounts via Friendbot...')
  await Promise.all([payer, ...musicians].map((kp) => fundViaFriendbot(kp.publicKey())))
  console.log('R7 funded payer and 3 musicians.')

  // Publish 3 fresh arrangement recordings signed by the 3 controlled musicians.
  const specs = [
    { file: 'drums.wav', title: 'drums', artist: 'R7 Musician 1', price: '10000000' },
    { file: 'bass.wav', title: 'bass', artist: 'R7 Musician 2', price: '20000000' },
    { file: 'keys.wav', title: 'keys', artist: 'R7 Musician 3', price: '30000000' },
  ]
  const now = Math.floor(Date.now() / 1000)
  const published = []
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i]
    const signer = musicians[i]
    const wav = readFileSync('fixtures/audio/' + spec.file)
    const info = JSON.parse(wasm.importRecording(wav))
    const agreement = `Controlled StemProof R7 rehearsal agreement for ${spec.title} (${run}).`
    const grant = {
      networkId: net.networkId,
      checkout: net.checkout,
      nativeSac: net.nativeSac,
      asset: net.nativeSac,
      musician: hex(signer.rawPublicKey()),
      payee: signer.publicKey(),
      source: info.digest,
      minPrice: spec.price,
      allowedFlags: 895,
      useCode: 1,
      validFrom: String(now - 60),
      validUntil: String(now + 86_400),
      agreementDigest: hex(wasm.agreementDigest(agreement)),
    }
    const grantSignature = signMessage(signer, 'publish stem', wasm.licenseGrantDigest(enc(grant)))
    const form = new FormData()
    form.set(
      'metadata',
      JSON.stringify({
        title: `${spec.title} (${run})`,
        artistName: spec.artist,
        genre: 'Electronic',
        grant,
        grantSignature,
        agreement,
      }),
    )
    form.set('audio', new Blob([wav], { type: 'audio/wav' }), spec.file)
    const res = await app.request('/api/v2/stems', { method: 'POST', body: form })
    if (res.status !== 201) {
      throw new Error(`Failed to publish ${spec.title}: HTTP ${res.status} ${await res.text()}`)
    }
    const { id } = await res.json()
    published.push({ id, grant, grantSignature, agreement })
  }
  console.log('R7 published 3 fresh signed recordings.')

  // Start active collector and verify readiness before checkout.
  collectorAbort = new AbortController()
  const collector = await hostedReceipts(sql, origin, collectorAbort.signal, {
    profile: net.epoch,
    checkout: net.checkout,
  })
  const ready = await collector.request('/v1/receipts/' + net.epoch + '/ready')
  assert.equal(ready.status, 200)

  const brief = {
    schema: 'stemproof/brief/1',
    label: 'R7 Recovery ' + run,
    campaignId: random(),
    recipientId: random(),
    useAt: String(now),
    useCode: 1,
  }
  const editor = hex(payer.rawPublicKey())
  const privateTerms = published.map((s) => ({
    salt: random(),
    campaignId: brief.campaignId,
    recipientId: brief.recipientId,
    editor,
    useCode: 1,
    validFrom: String(now - 60),
    validUntil: String(now + 86_400),
    flags: s.grant.allowedFlags & 1023,
    initialRecipe: null,
    agreement: s.agreement,
  }))
  const items = published.map((s, slot) => {
    const { networkId: _n, checkout: _c, nativeSac: _s, asset: _a, ...g } = s.grant
    return {
      ...g,
      slot,
      grantSignature: s.grantSignature,
      price: g.minPrice,
      grantedFlags: s.grant.allowedFlags & 1023,
      terms: hex(wasm.licenseTermsDigest(enc(privateTerms[slot]))),
    }
  })
  const purchase = {
    networkId: net.networkId,
    checkout: net.checkout,
    nativeSac: net.nativeSac,
    asset: net.nativeSac,
    payer: payer.publicKey(),
    orderId: random(),
    items,
  }
  const order = { profile: net.epoch, purchase, privateTerms }
  const digest = hex(wasm.licenseOrderDigest(enc(purchase)))
  const candidate = await simulate(purchase, digest, net)

  // Pre-send barrier: register candidate hash BEFORE wallet signing.
  const jobTransitions = []
  const recordState = (state, ledger) => {
    const entry = `${state}${ledger ? '@' + ledger : ''}`
    if (jobTransitions.at(-1) !== entry) jobTransitions.push(entry)
  }
  const putRes = await collector.request('/v1/receipts/' + net.epoch + '/' + candidate.txHash, { method: 'PUT' })
  assert.equal(putRes.status, 202)
  const putJob = await putRes.json()
  assert.equal(putJob.state, 'pending_rpc')
  recordState(putJob.state, putJob.ledger)
  const stemIds = published.map((s) => s.id)
  async function post(path, body) {
    const res = await app.request('/api/v2/' + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: enc(body),
    })
    assert.ok(res.ok, path + ' HTTP ' + res.status)
    return res.json()
  }
  async function authorize(action, resourceId, payloadDigest = EMPTY_PAYLOAD_DIGEST) {
    const wallet = payer.publicKey()
    const { nonceId, nonce, expiresAt, challengeText } = await post('auth/nonce', {
      wallet, action, resourceId, payloadDigest, deploymentEpoch: net.epoch,
    })
    assert.equal(challengeText, buildChallengeMessage({
      origin, network: net.networkId, epoch: net.epoch, wallet, action,
      resource: resourceId, payload: payloadDigest, nonceId, nonce, expiresAt,
    }))
    assert.ok(Date.parse(expiresAt) > Date.now())
    return { nonceId, signature: hex(payer.signMessage(Buffer.from(challengeText))) }
  }
  const input = {
    idempotencyKey: candidate.txHash, payer: purchase.payer, orderId: purchase.orderId,
    orderDigest: digest, expectedTxHash: candidate.txHash, accountSequence: candidate.sequence,
    minTime: Number(candidate.minTime), maxTime: Number(candidate.maxTime), maxFeeStroops: candidate.feeStroops,
    totalAmountUnits: items.reduce((sum, item) => sum + BigInt(item.price), 0n).toString(),
    settlementAsset: purchase.asset, orderedStemIds: stemIds, initialState: 'signing',
  }
  const auth = await authorize('checkout_intent', candidate.txHash, createHash('sha256').update(enc(input)).digest('hex'))
  const intent = await post('intents', { ...input, ...auth })
  assert.equal(intent.state, 'signing')
  assert.equal(intent.expectedTxHash, candidate.txHash)

  const tx = new Transaction(candidate.envelopeXdr, net.networkPassphrase)
  tx.sign(payer)
  const signedXdr = tx.toXDR()
  const signed = inspect(purchase, signedXdr, net, true, candidate)
  assert.equal(signed.txHash, candidate.txHash)
  const started = await post('intents/' + intent.intentId + '/transition', {
    payer: purchase.payer, state: 'send_started', expectedTxHash: signed.txHash,
    ...await authorize('checkout_intent', intent.intentId + '/send_started'),
  })
  assert.equal(started.state, 'send_started')
  await checkFunding(purchase, candidate, net)
  await broadcast(net, signedXdr, purchase, candidate)
  console.log('R7 broadcast once:', signed.txHash, '(simulating browser close before POST /orders)')

  // Confirm live ledger deltas while RPC is still visible.
  let liveAttempt
  for (let i = 0; !liveAttempt && i < 20; i++) {
    liveAttempt = await lookup(order, signed.txHash, digest)
    if (!liveAttempt) await wait(2000)
  }
  assert.equal(liveAttempt?.stage, 'confirmed', 'Transaction did not confirm on Testnet')
  const summary = paymentSummary(order, liveAttempt, digest)
  assert.deepEqual(summary.transfers.map(t => t.payee), musicians.map(m => m.publicKey()))
  for (const t of summary.transfers) {
    assert.equal(BigInt(t.after) - BigInt(t.before), BigInt(t.price), `Delta mismatch for ${t.payee}`)
  }
  console.log('R7 confirmed on ledger:', liveAttempt.ledger, 'fee:', summary.feeStroops)

  // Restart collector on the same disposable PostgreSQL DB and wait for durable proof.
  collectorAbort.abort()
  collectorAbort = new AbortController()
  const restarted = await hostedReceipts(sql, origin, collectorAbort.signal, {
    profile: net.epoch,
    checkout: net.checkout,
  })
  let job
  for (let i = 0; i < 120; i++) {
    job = await (await restarted.request('/v1/receipts/' + net.epoch + '/' + signed.txHash)).json()
    recordState(job.state, job.ledger)
    if (job.state === 'available') break
    assert.notEqual(job.state, 'blocked', JSON.stringify(job))
    await wait(5000)
  }
  assert.equal(job?.state, 'available', 'Collector did not publish proof bundle')
  const bundle = new Uint8Array(
    await (await restarted.request('/v1/receipts/' + net.epoch + '/' + signed.txHash + '/bundle')).arrayBuffer(),
  )
  assert.equal((await sql`select 1 from license_orders`).length, 0, 'Catalog must still be empty before recovery')
  console.log('R7 collector transitions:', jobTransitions.join(' -> '), '| bundle bytes:', bundle.byteLength)

  // Phase 4: Recover missing sale strictly via bounded proof import (zero RPC calls).
  const makeRecoverForm = () => {
    const form = new FormData()
    form.set('metadata', JSON.stringify({ purchase, txHash: signed.txHash, stemIds }))
    form.set('proof', new Blob([bundle], { type: 'application/json' }), 'proof.json')
    return form
  }
  const missing = makeRecoverForm()
  missing.delete('proof')
  assert.equal((await app.request('/api/v2/orders/recover', { method: 'POST', body: missing })).status, 400)
  assert.equal((await sql`select 1 from license_orders`).length, 0)
  const recovered = await app.request('/api/v2/orders/recover', { method: 'POST', body: makeRecoverForm() })
  if (recovered.status !== 200) {
    throw new Error(`Recovery failed: ${recovered.status} ${await recovered.text()}`)
  }
  assert.deepEqual(await recovered.json(), { txHash: signed.txHash, ledger: liveAttempt.ledger })

  // Repeat recovery and POST /orders to verify idempotency and single outbox event.
  const repeatRecover = await app.request('/api/v2/orders/recover', { method: 'POST', body: makeRecoverForm() })
  assert.equal(repeatRecover.status, 200)
  assert.deepEqual(await repeatRecover.json(), { txHash: signed.txHash, ledger: liveAttempt.ledger })

  const repeatOrders = await app.request('/api/v2/orders', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ purchase, txHash: signed.txHash, stemIds }),
  })
  assert.equal(repeatOrders.status, 200)
  assert.deepEqual(await repeatOrders.json(), { txHash: signed.txHash, ledger: liveAttempt.ledger })

  const orders = await sql`select order_id, payer_wallet, tx_hash, ledger, total_stroops from license_orders`
  assert.equal(orders.length, 1)
  assert.equal(orders[0].tx_hash, signed.txHash)
  const [settled] = await sql`select state,verified_ledger from checkout_intents where intent_id=${intent.intentId}`
  assert.equal(settled.state, 'verified')
  assert.equal(Number(settled.verified_ledger), liveAttempt.ledger)
  const events = await sql`select id, event from webhook_outbox`
  assert.equal(events.length, 1)
  assert.equal(events[0].event.type, 'payment.confirmed')

  // Verify buyer original access controls (unauthenticated 403, authenticated 200 with exact source digest).
  const originalChecks = []
  const loadedSources = []
  for (let i = 0; i < published.length; i++) {
    const id = published[i].id
    const denied = await app.request(`/api/v2/stems/${id}/original`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    })
    assert.equal(denied.status, 403)
    const allowed = await app.request(`/api/v2/stems/${id}/original`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mode: 'buyer',
        payer: payer.publicKey(),
        orderId: purchase.orderId,
        ...await authorize('download_original', id),
      }),
    })
    assert.equal(allowed.status, 200)
    const origBytes = new Uint8Array(await allowed.arrayBuffer())
    const origInfo = JSON.parse(wasm.importRecording(origBytes))
    assert.equal(origInfo.digest, published[i].grant.source)
    const { channels, frames, offset } = origInfo
    loadedSources.push({ channels, frames, pcm: origBytes.slice(offset, offset + frames * channels * 2) })
    originalChecks.push({ stemId: id, unauthenticatedStatus: 403, buyerStatus: 200, sourceDigest: origInfo.digest })
  }

  // Render arrangement, sign edition, build .stpf sidecar, and verify offline via WASM.
  const packed = packSources(loadedSources)
  const { unity } = JSON.parse(wasm.arrangementLimits())
  const recipe = encodeRecipe(loadedSources, unity)
  const masterWav = wasm.renderArrangement(recipe, packed)
  const masterDigest = JSON.parse(wasm.importRecording(masterWav)).digest
  const edition = {
    transactionHash: signed.txHash,
    editor,
    recipe: hex(recipe),
    masterDigest,
    signature: '00'.repeat(64),
  }
  const manifest = { schema: 'stemproof/manifest/4', purchase, privateTerms, edition }
  edition.signature = signMessage(payer, 'sign edition', wasm.arrangementEditionDigest(enc(manifest)))
  const sidecar = wasm.arrangementSidecar(enc(manifest), packed, bundle)

  const verifiedPublic = JSON.parse(
    wasm.verifyPublicSettlement(enc(purchase), net.epoch, signed.txHash, bundle, policyBytes, validatorsBytes, true),
  )
  assert.equal(verifiedPublic.ledger, liveAttempt.ledger)
  const offlineLedger = wasm.verifyArrangement(masterWav, sidecar, enc(brief), policyBytes, validatorsBytes)
  assert.equal(offlineLedger, liveAttempt.ledger)
  const review = backup => JSON.parse(wasm.review(masterWav, backup, enc(brief), policyBytes, validatorsBytes)).report
  assert.notEqual(review(undefined).overall, 'pass')
  const report = review(sidecar)
  assert.equal(report.overall, 'pass', JSON.stringify(report.findings.map(f => f.reason)))
  const files = { 'master.wav': masterWav, 'master.stpf': sidecar, 'brief.json': enc(brief),
    'policy.json': policyBytes, 'validators.toml': validatorsBytes }
  for (const [name, bytes] of Object.entries(files)) writeFileSync(join(storage.dir, name), bytes)
  const native = execFileSync(resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'),
    ['verify', 'master.wav', '--backup', 'master.stpf', '--brief', 'brief.json', '--policy', 'policy.json',
      '--validators', 'validators.toml', '--json'], { cwd: storage.dir, encoding: 'utf8' })
  assert.deepEqual(JSON.parse(native), report)
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ offline: true, serviceWorkers: 'block' })
    const attempts = []
    page.on('request', req => { if (/^https?:/.test(req.url())) attempts.push(req.resourceType()) })
    await page.goto(pathToFileURL('dist/verifier.html').href)
    for (const [id, file] of Object.entries({ policy: 'policy.json', validators: 'validators.toml',
      brief: 'brief.json', 'wav-a': 'master.wav', 'backup-a': 'master.stpf' })) {
      await page.getByTestId(id).setInputFiles(join(storage.dir, file))
    }
    await page.getByTestId('status-a').filter({ hasText: 'Pass' }).waitFor()
    assert.deepEqual(attempts, [])
  } finally {
    await browser.close()
  }

  const evidence = {
    network: 'testnet',
    profile: net.epoch,
    checkout: net.checkout,
    payer: payer.publicKey(),
    musicians: musicians.map((m) => m.publicKey()),
    orderId: purchase.orderId,
    orderDigest: digest,
    txHash: signed.txHash,
    ledger: liveAttempt.ledger,
    feeStroops: summary.feeStroops,
    transfers: summary.transfers.map((t) => ({
      slot: t.slot,
      payee: t.payee,
      price: t.price,
      before: t.before,
      after: t.after,
      delta: String(BigInt(t.after) - BigInt(t.before)),
    })),
    jobTransitions,
    bundleBytes: bundle.byteLength,
    orderCount: orders.length,
    masterDigest,
    policySha256: caps.policyFingerprint.policySha256,
    offlineCliAndBrowser: 'pass',
    outboxEvent: events[0].event,
    originalChecks,
    offlineVerifiedLedger: offlineLedger,
    offlinePublicSettlementLedger: verifiedPublic.ledger,
  }
  console.log('R7_EVIDENCE=' + JSON.stringify(evidence, null, 2))
} finally {
  collectorAbort.abort()
  await sql.end({ timeout: 2 }).catch(() => {})
  await storage.cleanup()
  await pg.stop()
}
