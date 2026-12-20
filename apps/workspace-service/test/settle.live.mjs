import {payoutCsv,payouts} from '../../studio/src/dashboard/payouts.ts'
import { audition, longRecipe, roundTrip } from './reviewRoundTrip.mjs'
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

export async function settle(base, studio, run, session) {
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
  const payer = session?.payer ?? key(3)
  const musician = session ? payer : key(0)
  const hex = (b) => Buffer.from(b).toString('hex')
  const sign = (pair, action, d) => session ? session.approve(action, hex(d)) :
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
  const longReview = process.argv.includes('--long-review')
  const seeds = JSON.parse(readFileSync('fixtures/catalog.json'))
  function recording(slot) {
    const name = ['drums', 'bass', 'keys'][slot]
    const wav = readFileSync('fixtures/audio/' + name + '.wav')
    if (!longReview) return wav
    const { offset, frames } = JSON.parse(wasm.importMono(wav))
    const pcm = Buffer.alloc(120 * 48000 * 2)
    pcm.fill(wav.subarray(offset, offset + frames * 2))
    return wasm.monoWav(pcm)
  }
  const { networkId, checkout, nativeSac, epoch: profile } = net
  const editor = hex(payer.rawPublicKey())
  if (!existsSync(state)) {
    const now = Math.floor(Date.now() / 1000)
    const published = []
    for (const slot of longReview ? [0, 1, 2] : [0]) {
      const signer = slot === 0 ? musician : key(slot)
      // Seeds carry an offline audio path that the strict submission schema rejects.
      const { audio: _audio, ...listing } = seeds[slot]
      const audio = recording(slot)
      Object.assign(listing.grant, {
        payee: signer.publicKey(), musician: hex(signer.rawPublicKey()),
        source: JSON.parse(wasm.importMono(audio)).digest,
        validFrom: String(now - 60), validUntil: String(now + 365 * 86400),
      })
      listing.title += ' · ' + run
      listing.grantSignature = await sign(signer, 'publish stem', wasm.standingGrantDigest(enc(listing.grant)))
      const form = new FormData()
      form.set('metadata', JSON.stringify(listing))
      form.set('audio', new Blob([audio]), 'recording.wav')
      published.push((await (await get(api + 'stems', { method: 'POST', body: form })).json()).id)
    }
    const id = published[0]
    const rows = await (await get(api + 'stems')).json()
    const stems = [0, 1, 2].map(i => rows.find(s => published[i] ? s.id === published[i]
      : s.seeded && s.grantSignature === seeds[i].grantSignature))
    if (session) await session.discover(stems, rows)
    else if (studio) {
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
      price: item.payee === payer.publicKey() ? '0' : item.minPrice,
      grantedFlags: 127,
      terms: hex(wasm.termsDigest(enc(privateTerms[i]))),
    }))
    const purchase = { networkId, checkout, nativeSac, payer: payer.publicKey(), orderId: random(), items }
    assert.equal(
      items.reduce((n, x) => n + BigInt(x.price), 0n),
      seeds.slice(session ? 1 : 0, 3).reduce((n, s) => n + BigInt(s.grant.minPrice), 0n),
    )
    writeFileSync(state, enc({ order: { profile, purchase, privateTerms }, brief, stems, longReview }), { flag: 'wx' })
  }
  const saved = JSON.parse(readFileSync(state))
  assert.equal(Boolean(saved.longReview), longReview, 'Resume the original run mode')
  const { order, brief, stems } = saved
  const { purchase, privateTerms } = order
  assert.equal(purchase.payer, payer.publicKey(), 'Resume with the original wallet')
  const digest = wasm.validateOrder(enc(order), enc(policy))
  const ids = []
  const pcm = []
  const previews = []
  for (const stem of stems) {
    const rows = await (await get(api + 'stems')).json()
    let id = rows.find((s) => s.grantSignature === stem.grantSignature)?.id
    if (!id) {
      const { grant, grantSignature, artistName, title, agreement } = stem
      const form = new FormData()
      form.set('metadata', JSON.stringify({ grant, grantSignature, artistName, title, agreement }))
      form.set('audio', new Blob([recording(grant.slot)]), 'recording.wav')
      id = (await (await get(api + 'stems', { method: 'POST', body: form })).json()).id
    }
    ids.push(id)
    assert.equal((await fetch(base + api + 'stems/' + id + '/original')).status, 403)
    const wav = Buffer.from(await (await get(api + 'stems/' + id + '/preview')).arrayBuffer())
    const info = JSON.parse(wasm.importMono(wav))
    assert.notEqual(info.digest, stem.grant.source)
    previews.push(wav.subarray(info.offset, info.offset + 2 * info.frames))
  }
  const path = dir + 'hash'
  if (!existsSync(path)) {
    const candidate = await simulate(purchase, digest, net)
    const tx = new Transaction(candidate.envelopeXdr, net.networkPassphrase)
    if (!session) tx.sign(payer)
    const envelope = session ? await session.sign(candidate.envelopeXdr) : tx.toXDR()
    const signed = inspect(purchase, envelope, net, true, candidate)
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
  const paid = summary.transfers.filter(t => t.payee !== purchase.payer)
  assert.equal(paid.length, session ? 2 : 3)
  for (const transfer of paid) {
    assert.equal(BigInt(transfer.after) - BigInt(transfer.before), BigInt(transfer.price))
  }
  console.log('Ledger', result.ledger, summary)
  await get(api + 'orders', { method: 'POST', body: enc({ purchase, txHash, stemIds: ids }) })
  for(const t of paid){
    const dashboard=await (await get(api+'musicians/'+t.payee+'/dashboard')).json()
    const sale=dashboard.sales.find(row=>row.txHash===txHash&&row.stemId===ids[t.slot])
    assert.equal(sale?.priceStroops,String(t.price))
    assert.equal(sale.ledger,result.ledger)
    assert.equal(sale.orderId,purchase.orderId)
    const selected=payouts(dashboard.sales,sale.stemId,'','').sales.filter(s=>s.txHash===txHash)
    assert.equal(selected.length,1)
    const csv=payoutCsv(selected)
    assert(csv.includes('"'+t.price+'"')&&csv.includes(txHash))
    writeFileSync(dir+'payout-'+t.slot+'.csv',csv)
  }
  for (const [slot, id] of ids.entries()) {
    const wallet = payer.publicKey()
    const { nonceId, nonce, message } = await (await get(api + 'auth/nonce', {
      method: 'POST', body: enc({ wallet, action: 'download_original', resourceId: id }),
    })).json()
    assert.match(nonce, /^[a-f0-9]{64}$/)
    assert.equal(message, ['StemProof: authorize download_original', wallet, id, nonce].join('\n'))
    const params = new URLSearchParams({
      mode: 'buyer', payer: wallet, orderId: purchase.orderId, nonceId,
      signature: hex(await payer.signMessage(Buffer.from(message))),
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
  const recipe = longReview ? longRecipe() : Buffer.from('0100000afc80' + '00000000000afc80000000000001000000'.repeat(3), 'hex')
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
  edition.signature = await sign(payer, 'sign edition', wasm.editionDigest(enc(manifest)))
  const ctx = new wasm.DeliveryContext(enc(brief), enc(policy), nodes, proof)
  const wav = ctx.write('private', enc(manifest), ...pcm)
  ctx.free()
  writeFileSync(dir + 'licensed.wav', wav)
  if (longReview || session) {
    if (longReview) {
      assert(pcm.every(source => source.length === 120 * 48000 * 2))
      assert(wav.length > 42 * 1024 ** 2)
    }
    await roundTrip({ base, dir, payer, wav, brief, policy, validators,
      previews: [audition(recipe, previews, longReview ? 'Two-minute signed mix' : 'Marketplace mix')] })
  }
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
