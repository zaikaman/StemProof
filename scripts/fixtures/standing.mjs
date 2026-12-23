import { createRequire } from 'node:module'
import { createHash, randomBytes } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import * as wasm from '../../generated/stemproof.js'
import { TESTNET as net } from '../../packages/stellar/src/deployment.ts'
import { simulate, broadcast } from '../../packages/stellar/src/simulate.ts'
import { inspect } from '../../packages/stellar/src/inspect.ts'
const { Transaction, Keypair, xdr, Networks } = createRequire(
  new URL('../../packages/stellar/package.json', import.meta.url),
)('@stellar/stellar-sdk')
assert.equal(net.networkPassphrase, Networks.TESTNET)
const mode = process.argv[2]
assert(['checkout', 'package'].includes(mode))
const home = process.env.LOCALAPPDATA + '/StemProof/'
const dir = '.local/' + net.epoch + '/'
mkdirSync(dir, { recursive: true })
const read = (p) => readFileSync('fixtures/' + p)
const json = (p) => JSON.parse(read(p))
const save = (p, v) => writeFileSync('fixtures/' + p, JSON.stringify(v, null, 2) + '\n')
const enc = (v) => Buffer.from(JSON.stringify(v))
const hex = (b) => Buffer.from(b).toString('hex')
const random = () => hex(randomBytes(32))
const sha = (b) => createHash('sha256').update(b).digest()
wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
const keys = Array.from({ length: 5 }, (_, i) =>
  Keypair.fromSecret(
    execFileSync(
      home + 'tools/bin/stellar.exe',
      ['keys', 'show', 'standing-' + i, '--config-dir', home + 'standing-v2'],
      { encoding: 'utf8' },
    ).trim(),
  ),
)
const pub = (i) => hex(keys[i].rawPublicKey())
const sign = (i, action, d) =>
  hex(keys[i].sign(sha('Stellar Signed Message:\nStemProof: ' + action + '\n' + hex(d))))
const names = ['drums', 'bass', 'keys']
const sources = names.map((n) => read('audio/' + n + '.wav'))
const info = sources.map((b) => JSON.parse(wasm.importMono(b)))
const pcm = sources.map((b, i) => b.subarray(info[i].offset, info[i].offset + info[i].frames * 2))
const { networkId, checkout, nativeSac } = net
const editor = pub(3),
  payer = keys[3].publicKey()
const state = dir + 'orders.json'
if (!existsSync(state)) {
  assert.equal(mode, 'checkout')
  const now = Math.floor(Date.now() / 1000)
  const validFrom = String(now - 300),
    validUntil = String(now + 2 * 365 * 86400)
  const seeds = [0, 1, 2, 4].map((i) => {
    const slot = i === 4 ? 1 : i
    const agreement =
      'Controlled testnet demonstration. Permission to publish this synthetic ' +
      names[slot] +
      ' fixture and its demo agreement, distribute the finished mix and deliver sources to the licensed recipient within the signed window. Only the signed edits are permitted.'
    const grant = {
      networkId,
      checkout,
      nativeSac,
      slot,
      musician: pub(i),
      payee: keys[i].publicKey(),
      source: info[slot].digest,
      minPrice: String((slot + 2) * 10000000),
      allowedFlags: i === 4 ? 111 : 127,
      useCode: 1,
      validFrom,
      validUntil,
      agreementDigest: hex(wasm.agreementDigest(agreement)),
    }
    const grantSignature = sign(i, 'publish stem', wasm.standingGrantDigest(enc(grant)))
    assert(wasm.verifyStandingGrant(enc(grant), Buffer.from(grantSignature, 'hex')))
    return {
      grant,
      agreement,
      grantSignature,
      title: ['Tight Kit', 'Warm Sub', 'Rhodes Pulse', null, 'Locked Gain'][i],
      artistName: ['Maya', 'James', 'Sofia', null, 'Devon'][i],
    }
  })
  save('catalog.json', seeds)
  const snapshot = json('trust/policy.json')
  const deployment = json('trust/deployment.json')
  assert.equal(deployment.checkout, net.checkout)
  assert.equal(deployment.wasmHash, net.deploymentWasmHash)
  const signers = [0, 1, 2, 3].map((i) => ({
    participantId: pub(i),
    publicKey: pub(i),
    role: i === 3 ? 'editor' : 'musician',
    displayLabel: 'Controlled demo ' + (i === 3 ? 'producer' : seeds[i].artistName),
    ...(i === 3 ? {} : { payout: keys[i].publicKey() }),
  }))
  const policy = {
    ...snapshot,
    schema: 'stemproof/policy/2',
    policyId: hex(sha(read('trust/deployment.json'))),
    issuedAt: String(now),
    networkPassphrase: net.networkPassphrase,
    epoch: net.epoch,
    firstLedger: net.firstLedger,
    lastLedger: net.firstLedger + (snapshot.lastLedger - snapshot.firstLedger),
    protocol: net.protocol,
    checkout,
    nativeSac,
    deploymentWasmHash: net.deploymentWasmHash,
    signers,
  }
  wasm.validatePolicy(enc(policy), read('trust/validators.toml'))
  save('trust/policy.json', policy)
  const orders = {}
  for (const id of ['a', 'b']) {
    const brief = json('briefs/' + id + '.json')
    brief.label = 'Northstar ' + (id === 'a' ? 'Spring' : 'Winter')
    brief.useAt = String(now + 86400)
    save('briefs/' + id + '.json', brief)
    const privateTerms = seeds.slice(0, 3).map(({ agreement }) => ({
      salt: random(),
      campaignId: brief.campaignId,
      recipientId: brief.recipientId,
      editor,
      useCode: 1,
      validFrom,
      validUntil: String(now + 365 * 86400),
      flags: 127,
      initialRecipe: null,
      agreement,
    }))
    const items = seeds
      .slice(0, 3)
      .map(({ grant: { checkout: _checkout, nativeSac: _nativeSac, networkId: _networkId, ...item }, grantSignature }, i) => ({
        ...item,
        grantSignature,
        price: item.minPrice,
        grantedFlags: 127,
        terms: hex(wasm.termsDigest(enc(privateTerms[i]))),
      }))
    orders[id] = {
      purchase: { networkId, checkout, nativeSac, payer, orderId: random(), items },
      privateTerms,
    }
  }
  writeFileSync(state, enc(orders), { flag: 'wx' })
}
const orders = JSON.parse(readFileSync(state))
for (const id of ['a', 'b']) {
  const { purchase, privateTerms } = orders[id]
  assert.equal(payer, purchase.payer)
  const folder = 'receipts/' + id + '/'
  const journal = dir + id + '.hash'
  if (mode === 'checkout') {
    if (!existsSync(journal)) {
      const candidate = await simulate(purchase, hex(wasm.orderDigest(enc(purchase))), net)
      const tx = new Transaction(candidate.envelopeXdr, net.networkPassphrase)
      tx.sign(keys[3])
      const signed = inspect(purchase, tx.toXDR(), net, true, candidate)
      writeFileSync(journal, signed.txHash, { flag: 'wx', flush: true })
      console.log(id, signed.txHash)
      await broadcast(net, signed.envelopeXdr)
    }
    const hash = readFileSync(journal, 'utf8')
    for (let attempt = 0; attempt < 30; attempt++) {
      const r = (
        await (
          await fetch(net.rpcUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash } }),
          })
        ).json()
      ).result
      if (r.status === 'NOT_FOUND') {
        await wait(3000)
        continue
      }
      assert.equal(r.status, 'SUCCESS')
      const { status, ledger, envelopeXdr, resultXdr, resultMetaXdr } = r
      assert.equal(inspect(purchase, envelopeXdr, net).txHash, hash)
      const fee = xdr.TransactionResult.fromXDR(resultXdr, 'base64').feeCharged.toString()
      save(folder + 'capture.json', { hash, status, ledger, fee, envelopeXdr, resultXdr, resultMetaXdr })
      save(folder + 'order.json', { purchase, transactionHash: hash })
      console.log(id, hash, ledger, fee)
      break
    }
    assert.equal(json(folder + 'capture.json').hash, hash)
    continue
  }
  const { transactionHash } = json(folder + 'order.json')
  const ctx = new wasm.DeliveryContext(
    read('briefs/' + id + '.json'),
    read('trust/policy.json'),
    read('trust/validators.toml'),
    read(folder + 'proof.json'),
  )
  for (const recut of id === 'a' ? [false, true] : [false]) {
    const n = recut ? 288000 : 720000
    const recipe = Buffer.alloc(57)
    recipe[0] = 1
    recipe[1] = Number(recut)
    recipe.writeUInt32BE(n, 2)
    for (let i = 6; i < 57; i += 17) {
      recipe.writeUInt32BE(n, i + 4)
      recipe.writeUInt32BE(65536, i + 12)
    }
    const mix = wasm.renderMix(recipe, ...pcm)
    const edition = {
      transactionHash,
      editor,
      recipe: hex(recipe),
      masterDigest: JSON.parse(mix.info).hash,
      signature: '00'.repeat(64),
    }
    mix.free()
    const manifest = { schema: 'stemproof/manifest/2', purchase, privateTerms, edition }
    edition.signature = sign(3, 'sign edition', wasm.editionDigest(enc(manifest)))
    const check = JSON.parse(ctx.inspect(enc(manifest), ...pcm))
    if (!check.private) console.error(check)
    assert(check.private)
    const put = (file, kind) =>
      writeFileSync('fixtures/masters/' + file, ctx.write(kind, enc(manifest), ...pcm))
    put((recut ? 'recut' : id) + '.wav', 'private')
    if (id === 'a' && !recut) {
      put('a.stpf', 'backup')
      put('stripped.wav', 'listening')
    }
  }
  ctx.free()
}
