// Executes real controlled Testnet checkout_v4 orders on CATALOG using a disposable
// buyer wallet kept outside the repository, registers each transaction with the live
// receipt collector, and records verified settlements via POST /api/v3/orders.
//
// Usage:
//   node scripts/fixtures/record-v4-orders.mjs [http://localhost:5173]
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { CATALOG } from '../../packages/stellar/src/deployment.ts'
import { TESTNET_USDC, USDC_ISSUER } from '../../packages/stellar/src/assets.ts'
import { simulate } from '../../packages/stellar/src/simulate.ts'
import { rpcServer } from '../../packages/stellar/src/network.ts'
import * as wasm from '../../generated/stemproof.js'

const { Asset, Horizon, Keypair, Operation, TransactionBuilder } = createRequire(
  new URL('../../packages/stellar/package.json', import.meta.url),
)('@stellar/stellar-sdk')

wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

const apiOrigin = (process.argv[2] ?? 'http://localhost:5173').replace(/\/+$/, '')
const home = join(process.env.LOCALAPPDATA ?? '', 'StemProof')
const configDir = join(home, 'standing-v2')
const stellarBin = join(home, 'tools/bin/stellar.exe')
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org')
const usdcAsset = new Asset('USDC', USDC_ISSUER)
const enc = (v) => Buffer.from(JSON.stringify(v))
const hex = (b) => Buffer.from(b).toString('hex')
const compact = (h) => 'b64:' + Buffer.from(h, 'hex').toString('base64')

function ensureBuyer(name) {
  try {
    const secret = execFileSync(stellarBin, ['keys', 'show', name, '--config-dir', configDir], { encoding: 'utf8' }).trim()
    return Keypair.fromSecret(secret)
  } catch {
    const kp = Keypair.random()
    execFileSync(stellarBin, ['keys', 'add', name, '--secret-key', '--config-dir', configDir], {
      input: kp.secret() + '\n',
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    return kp
  }
}

async function ensureBuyerFundedWithUsdc(kp, minUsdc = 1.5) {
  let account
  try {
    account = await horizon.loadAccount(kp.publicKey())
  } catch (err) {
    if (err?.response?.status !== 404) throw err
    const res = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(kp.publicKey())}`)
    if (!res.ok) throw Error(`Friendbot failed: HTTP ${res.status}`)
    account = await horizon.loadAccount(kp.publicKey())
  }
  const line = account.balances.find(
    (b) => b.asset_type !== 'native' && b.asset_code === 'USDC' && b.asset_issuer === USDC_ISSUER,
  )
  const bal = Number(line?.balance ?? 0)
  if (!line || bal < minUsdc) {
    const target = (2.0 - bal).toFixed(7)
    const txBuilder = new TransactionBuilder(account, {
      fee: '1000',
      networkPassphrase: CATALOG.networkPassphrase,
    })
    if (!line) txBuilder.addOperation(Operation.changeTrust({ asset: usdcAsset }))
    txBuilder.addOperation(
      Operation.pathPaymentStrictReceive({
        sendAsset: Asset.native(),
        sendMax: '20.0000000',
        destination: kp.publicKey(),
        destAsset: usdcAsset,
        destAmount: target,
        path: [],
      }),
    )
    const tx = txBuilder.setTimeout(60).build()
    tx.sign(kp)
    await horizon.submitTransaction(tx)
  }
}

async function waitForRpcConfirmation(server, txHash) {
  for (let i = 0; i < 40; i++) {
    const res = await server.getTransaction(txHash)
    if (res.status === 'SUCCESS') return res.ledger
    if (res.status === 'FAILED') throw Error(`Transaction failed on Testnet: ${txHash}`)
    await new Promise((r) => setTimeout(r, 1500))
  }
  throw Error(`Timed out waiting for ${txHash}`)
}

const buyer = ensureBuyer('v4-demo-buyer')
await ensureBuyerFundedWithUsdc(buyer)

const stems = await (await fetch(`${apiOrigin}/api/v3/stems?checkout=1`)).json()
const existingOrders = await (
  await fetch(`${apiOrigin}/api/v3/orders?payer=${encodeURIComponent(buyer.publicKey())}`)
).json()
const alreadyBought = new Set(existingOrders.flatMap((o) => o.stem_ids ?? []))

const orderPlans = [
  {
    label: 'Clearline 3-wallet USDC',
    titles: ['Quartz Pulse', 'Copper Sub', 'Prism Chords'],
    asset: TESTNET_USDC.contractId,
  },
  {
    label: 'Treasury W-address + Hybrid PQ USDC',
    titles: ['Vault Kick', 'Ledger Brass', 'Cipher Pad'],
    asset: TESTNET_USDC.contractId,
  },
  {
    label: 'Hybrid PQ XLM',
    titles: ['Lattice Bell'],
    asset: CATALOG.nativeSac,
  },
]

const server = rpcServer(CATALOG)
const summary = []

for (const plan of orderPlans) {
  const chosen = plan.titles.map((title) => {
    const row = stems.find((s) => s.title === title)
    assert(row, `Missing live stem: ${title}`)
    assert.equal(row.grant.asset, plan.asset, `Asset mismatch for ${title}`)
    return row
  })
  const stemIds = chosen.map((s) => s.id)
  if (stemIds.every((id) => alreadyBought.has(id))) {
    summary.push({ label: plan.label, status: 'already_recorded', txHash: '(existing)', ledger: '-' })
    continue
  }

  const orderId = randomBytes(32).toString('hex')
  const campaignId = randomBytes(32).toString('hex')
  const recipientId = randomBytes(32).toString('hex')
  const editor = hex(buyer.rawPublicKey())
  const now = Math.floor(Date.now() / 1000)
  const validUntil = String(Math.min(...chosen.map((s) => Number(s.grant.validUntil))))
  const inlinePqKeys = []

  const items = chosen.map((stem, slot) => {
    const { networkId: _n, checkout: _c, nativeSac: _s, asset: _a, ...g } = stem.grant
    const terms = {
      salt: randomBytes(32).toString('hex'),
      campaignId,
      recipientId,
      editor,
      useCode: 1,
      validFrom: String(Math.max(now, Number(g.validFrom))),
      validUntil,
      flags: g.allowedFlags,
      initialRecipe: null,
      agreement: stem.agreement,
    }
    const pqKey = stem.pq && compact(stem.pq.publicKey)
    if (pqKey && !inlinePqKeys.includes(pqKey)) inlinePqKeys.push(pqKey)
    return {
      ...g,
      slot,
      grantSignature: stem.grantSignature,
      ...(stem.pq
        ? {
            inlinePqIndex: inlinePqKeys.indexOf(pqKey),
            pqSig: compact(stem.pq.pqSig),
            walletPqBindingSig: stem.pq.walletPqBindingSig,
          }
        : {}),
      price: g.minPrice,
      grantedFlags: g.allowedFlags & 1023,
      terms: hex(wasm.licenseTermsDigest(enc(terms))),
    }
  })

  const purchase = {
    networkId: CATALOG.networkId,
    checkout: CATALOG.checkout,
    nativeSac: CATALOG.nativeSac,
    asset: plan.asset,
    ...(inlinePqKeys.length ? { inlinePqKeys } : {}),
    payer: buyer.publicKey(),
    orderId,
    items,
  }
  const digest = hex(wasm.licenseOrderDigest(enc(purchase)))
  const candidate = await simulate(purchase, digest, CATALOG)
  const tx = TransactionBuilder.fromXDR(candidate.envelopeXdr, CATALOG.networkPassphrase)
  tx.sign(buyer)
  const txHash = Buffer.from(tx.hash()).toString('hex')
  assert.equal(txHash, candidate.txHash, `Signed hash mismatch for ${plan.label}`)

  // Pre-register with the receipt collector before broadcast (matches Studio R2 contract).
  const regRes = await fetch(`${apiOrigin}/v1/receipts/${CATALOG.epoch}/${txHash}`, {
    method: 'PUT',
    headers: { Origin: apiOrigin },
  })
  assert(regRes.ok, `Receipt registration failed for ${plan.label}: HTTP ${regRes.status}`)

  const sendRes = await server.sendTransaction(tx)
  assert(
    sendRes.status === 'PENDING' || sendRes.status === 'DUPLICATE',
    `Send failed for ${plan.label}: ${sendRes.status} ${JSON.stringify(sendRes.errorResult ?? '')}`,
  )
  const ledger = await waitForRpcConfirmation(server, txHash)

  const recRes = await fetch(`${apiOrigin}/api/v3/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ purchase, txHash, stemIds }),
  })
  const recBody = await recRes.text()
  assert.equal(recRes.status, 200, `Order record failed for ${plan.label}: HTTP ${recRes.status} ${recBody}`)
  const recorded = JSON.parse(recBody)
  summary.push({
    label: plan.label,
    status: 'recorded',
    txHash: recorded.txHash,
    ledger: recorded.ledger ?? ledger,
  })
}

console.log('Buyer wallet:', buyer.publicKey())
console.table(summary)
