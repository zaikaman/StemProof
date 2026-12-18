// Operator-only Stellar Testnet exercise. A durable hash prevents a retry from paying twice.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { Transaction, Keypair, Networks } from '@stellar/stellar-sdk'
import * as wasm from '../../../generated/stemproof.js'
import { TESTNET as net } from '../../../packages/stellar/src/deployment.ts'
import { simulate, broadcast, checkFunding } from '../../../packages/stellar/src/simulate.ts'
import { inspect } from '../../../packages/stellar/src/inspect.ts'
import { lookup, paymentSummary } from '../../../packages/stellar/src/lookup.ts'
import { chromium } from '@playwright/test'

export async function settle(base, studio, run) {
  assert.match(run, /^[a-zA-Z0-9-]{1,48}$/)
  assert.equal(net.networkPassphrase, Networks.TESTNET)
  const dir = '.local/' + net.epoch + '/live-' + run + '/'
  mkdirSync(dir, { recursive: true })
  const home = process.env.LOCALAPPDATA + '/StemProof/'
  const key = (i) =>
    Keypair.fromSecret(
      execFileSync(
        home + 'tools/bin/stellar.exe',
        ['keys', 'show', 'standing-' + i, '--config-dir', home + 'standing-v2'],
        { encoding: 'utf8' },
      ).trim(),
    )
  const musician = key(0),
    payer = key(3)
  const hex = (b) => Buffer.from(b).toString('hex')
  const sign = (pair, action, d) =>
    hex(
      pair.sign(
        createHash('sha256')
          .update('Stellar Signed Message:\nStemProof: ' + action + '\n' + hex(d))
          .digest(),
      ),
    )
  const enc = (o) => Buffer.from(JSON.stringify(o))
  const random = () => hex(randomBytes(32))
  assert.equal(new URL(base).hostname, '127.0.0.1')
  const get = async (path, opts) => {
    const r = await fetch(base + path, { ...opts, redirect: 'error' })
    if (!r.ok) throw Error(path.split('?')[0] + ' ' + r.status + ' ' + (await r.text()))
    return r
  }
  const state = dir + 'order.json'
  const api = '/api/v2/'
  const { policy, validators } = await (await get(api + 'trust')).json()
  const nodes = Buffer.from(validators)
  wasm.validatePolicy(enc(policy), nodes)
  const seed = JSON.parse(readFileSync('fixtures/catalog.json'))[0]
  seed.grant.payee = musician.publicKey()
  seed.grant.musician = hex(musician.rawPublicKey())
  const { networkId, checkout, nativeSac, epoch: profile } = net
  const editor = hex(payer.rawPublicKey())
  if (!existsSync(state)) {
    const now = Math.floor(Date.now() / 1000)
    seed.grant.validFrom = String(now - 60)
    seed.grant.validUntil = String(now + 365 * 86400)
    seed.title = 'Tight Kit · ' + run
    seed.grantSignature = sign(musician, 'publish stem', wasm.standingGrantDigest(enc(seed.grant)))
    const form = new FormData()
    form.set('metadata', JSON.stringify(seed))
    form.set('audio', new Blob([readFileSync('fixtures/audio/drums.wav')]), 'drums.wav')
    const { id } = await (await get(api + 'stems', { method: 'POST', body: form })).json()
    const rows = await (await get(api + 'stems')).json()
    const stems = [
      rows.find((s) => s.id === id),
      ...[1, 2].map((i) => rows.find((s) => s.seeded && s.grant.slot === i && s.grant.allowedFlags === 127)),
    ]
    if (studio) {
      const browser = await chromium.launch()
      try {
        const page = await browser.newPage()
        await page.goto(studio + '/?stem=' + id + '#studio')
        await page.getByRole('button', { name: 'Play mix' }).waitFor()
        assert.equal(await page.getByRole('combobox', { name: 'Drums' }).inputValue(), id)
      } finally {
        await browser.close()
      }
    }
    const brief = {
      schema: 'stemproof/brief/1',
      label: 'Northstar Spring',
      campaignId: random(),
      recipientId: random(),
      useAt: String(now),
      useCode: 1,
    }
    const privateTerms = stems.map((s) => ({
      salt: random(),
      campaignId: brief.campaignId,
      recipientId: brief.recipientId,
      editor,
      useCode: 1,
      validFrom: String(now),
      validUntil: String(now + 86400),
      flags: 127,
      initialRecipe: null,
      agreement: s.agreement,
    }))
    const items = stems.map(({ grant: { networkId, checkout, nativeSac, ...item }, grantSignature }, i) => ({
      ...item,
      grantSignature,
      price: item.minPrice,
      grantedFlags: 127,
      terms: hex(wasm.termsDigest(enc(privateTerms[i]))),
    }))
    const purchase = { networkId, checkout, nativeSac, payer: payer.publicKey(), orderId: random(), items }
    assert.equal(
      items.reduce((n, x) => n + BigInt(x.price), 0n),
      90000000n,
    )
    writeFileSync(state, enc({ order: { profile, purchase, privateTerms }, brief, stems }), { flag: 'wx' })
  }
  const { order, brief, stems } = JSON.parse(readFileSync(state))
  const { purchase, privateTerms } = order
  const digest = wasm.validateOrder(enc(order), enc(policy))
  const ids = []
  const pcm = []
  for (const stem of stems) {
    const rows = await (await get(api + 'stems')).json()
    let id = rows.find((s) => s.grantSignature === stem.grantSignature)?.id
    if (!id) {
      const { grant, grantSignature, artistName, title, agreement } = stem
      const form = new FormData()
      form.set('metadata', JSON.stringify({ grant, grantSignature, artistName, title, agreement }))
      form.set('audio', new Blob([readFileSync('fixtures/audio/drums.wav')]), 'drums.wav')
      id = (await (await get(api + 'stems', { method: 'POST', body: form })).json()).id
    }
    ids.push(id)
    const wav = Buffer.from(await (await get(api + 'stems/' + id + '/preview')).arrayBuffer())
    const info = JSON.parse(wasm.importMono(wav))
    assert.notEqual(info.digest, stem.grant.source)
  }
  const path = dir + 'hash'
  if (!existsSync(path)) {
    const candidate = await simulate(purchase, digest, net)
    const tx = new Transaction(candidate.envelopeXdr, net.networkPassphrase)
    tx.sign(payer)
    const signed = inspect(purchase, tx.toXDR(), net, true, candidate)
    await checkFunding(purchase, candidate, net)
    writeFileSync(path, signed.txHash, { flag: 'wx', flush: true })
    await broadcast(net, signed.envelopeXdr)
  }
  const txHash = readFileSync(path, 'utf8')
  const endpoint = '/v1/receipts/' + profile + '/' + txHash
  console.log('Collecting', txHash)
  await get(endpoint, { method: 'PUT' })
  let result
  for (let i = 0; !result && i < 8; i++) result = await lookup(order, txHash, digest)
  assert.equal(result?.stage, 'confirmed')
  const summary = paymentSummary(order, result, digest)
  assert.equal(summary.transfers.length, 3)
  console.log('Ledger', result.ledger, summary)
  await get(api + 'orders', { method: 'POST', body: enc({ purchase, txHash, stemIds: ids }) })
  for (const [slot, id] of ids.entries()) {
    const wallet = payer.publicKey()
    const { nonceId, nonce, message } = await (await get(api + 'auth/nonce', {
      method: 'POST', body: enc({ wallet, action: 'download_original', resourceId: id }),
    })).json()
    assert.match(nonce, /^[a-f0-9]{64}$/)
    assert.equal(message, ['StemProof: authorize download_original', wallet, id, nonce].join('\n'))
    const params = new URLSearchParams({
      mode: 'buyer', payer: wallet, orderId: purchase.orderId, nonceId,
      signature: hex(payer.signMessage(Buffer.from(message))),
    })
    const wav = Buffer.from(await (await get(api + 'stems/' + id + '/original?' + params)).arrayBuffer())
    const info = JSON.parse(wasm.importMono(wav))
    assert.equal(info.digest, purchase.items[slot].source)
    pcm.push(wav.subarray(info.offset, info.offset + 2 * info.frames))
  }
  assert((await (await get(api + 'orders?payer=' + purchase.payer)).json()).some((o) => o.tx_hash === txHash))
  for (let i = 0; i < 100; i++) {
    const job = await (await get(endpoint)).json()
    if (job.state === 'available') break
    assert.notEqual(job.state, 'blocked', JSON.stringify(job))
    await wait(10000)
  }
  const proof = Buffer.from(await (await get(endpoint + '/bundle')).arrayBuffer())
  wasm.verifySettlement(enc(order), txHash, proof, enc(policy), nodes)
  const recipe = Buffer.from('0100000afc80' + '00000000000afc80000000000001000000'.repeat(3), 'hex')
  const mix = wasm.renderMix(recipe, ...pcm)
  const masterDigest = JSON.parse(mix.info).hash
  mix.free()
  const edition = {
    transactionHash: txHash,
    masterDigest,
    recipe: hex(recipe),
    editor,
    signature: '00'.repeat(64),
  }
  const manifest = { schema: 'stemproof/manifest/2', purchase, privateTerms, edition }
  edition.signature = sign(payer, 'sign edition', wasm.editionDigest(enc(manifest)))
  const ctx = new wasm.DeliveryContext(enc(brief), enc(policy), nodes, proof)
  const wav = ctx.write('private', enc(manifest), ...pcm)
  ctx.free()
  writeFileSync(dir + 'licensed.wav', wav)
  for (const [b, expected] of [
    [brief, 'pass'],
    [{ ...brief, campaignId: random() }, 'fail'],
  ]) {
    const { report } = JSON.parse(wasm.review(wav, undefined, enc(b), enc(policy), nodes))
    assert.equal(report.overall, expected)
    assert(report.findings.some((f) => f.check === 'settlement' && f.status === 'pass'))
    console.log('Offline', expected)
  }
}
