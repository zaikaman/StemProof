// Operator observation only. Wallet interaction and submission stay in Studio.
import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import * as core from '../../generated/stemproof.js'
import { build } from '../../packages/stellar/src/build.ts'
import { lookup, paymentSummary } from '../../packages/stellar/src/lookup.ts'
import { marker } from '../../packages/stellar/src/marker.ts'
import { checkNetwork, resolveProfile, rpcServer } from '../../packages/stellar/src/network.ts'
import { simulate } from '../../packages/stellar/src/simulate.ts'
import { checkDeltas, checkPair, requireThirdRejection } from './checks.ts'

const { Keypair, xdr, rpc } = createRequire(new URL('../../packages/stellar/package.json', import.meta.url))('@stellar/stellar-sdk')
const dir = process.env.STEMPROOF_PILOT_DIR
const txHash = process.env.STEMPROOF_TX_HASH
let phase = 'explicit testnet approval'

function read(name, limit = 128 * 1024) {
  const path = join(dir, name)
  const info = statSync(path)
  assert(info.isFile() && info.size > 0 && info.size <= limit)
  const bytes = readFileSync(path)
  assert(bytes.length === info.size)
  return bytes
}

async function balances(server, purchase, ledger) {
  const accounts = [purchase.payer, ...purchase.items.map(i => i.payee)]
  const keys = accounts.map(address => xdr.LedgerKey.account(new xdr.LedgerKeyAccount({
    accountId: Keypair.fromPublicKey(address).xdrPublicKey(),
  })))
  const rows = await server.getLedgerEntries(...keys)
  assert(Number.isSafeInteger(rows.latestLedger) && rows.latestLedger >= ledger)
  const amounts = keys.map(key => {
    const rowsForKey = rows.entries.filter(e => e.key.toXDR('base64') === key.toXDR('base64'))
    if (!rowsForKey.length) return null
    assert(rowsForKey.length === 1 && rowsForKey[0].val.type === 'account')
    return rowsForKey[0].val.account.balance.toString()
  })
  assert(amounts[0])
  return { ledger: rows.latestLedger, amounts }
}

async function run() {
  const profile = resolveProfile(process.env.STEMPROOF_PROFILE)
  assert(process.env.STEMPROOF_TEST_WALLET_APPROVED === 'yes' && process.env.STEMPROOF_FRESH_KEYS === 'confirmed')
  assert(dir && process.env.STELLAR_RPC_URL === profile.rpcUrl && process.env.STEMPROOF_CHECKOUT === profile.checkout)
  assert(!txHash || /^[a-f0-9]{64}$/.test(txHash))
  core.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  phase = 'independent policy, validator snapshot, orders and fresh key inventory'
  const policy = read('policy.json')
  const validators = read('validators.toml')
  core.validatePolicy(policy, validators)
  const trust = JSON.parse(core.strictJson(policy))
  assert(trust.epoch === profile.epoch && trust.deploymentWasmHash === profile.deploymentWasmHash)
  const bytes = read('order.json')
  const negativeBytes = read('negative.json')
  const digest = core.validateOrder(bytes, policy)
  const negativeDigest = core.validateOrder(negativeBytes, policy)
  const order = JSON.parse(core.strictJson(bytes))
  const negative = JSON.parse(core.strictJson(negativeBytes))
  const { purchase } = order
  const historical = JSON.parse(readFileSync('fixtures/trust/policy.json', 'utf8')).signers.map(s => s.publicKey)
  checkPair(negative.purchase, purchase, historical)
  assert(!historical.includes(order.privateTerms[0].editor))
  assert(negative.privateTerms[0].editor === order.privateTerms[0].editor)
  phase = 'testnet protocol and marker lookup'
  const server = rpcServer(profile)
  const ledger = await checkNetwork(server, profile)
  const [validMarker, invalidMarker, snapshot] = await Promise.all([
    marker(order, digest), marker(negative, negativeDigest), balances(server, purchase, ledger),
  ])
  assert(invalidMarker.state === 'absent')
  const baseline = 'opening-' + digest + '.json'
  if (!txHash) {
    phase = 'unsettled orders, policy coverage and fresh third destination'
    assert(validMarker.state === 'absent' && snapshot.amounts[3] === null)
    assert(trust.firstLedger <= ledger && ledger <= trust.lastLedger)
    phase = 'one-stroop unsigned negative simulation'
    const account = await server.getAccount(purchase.payer)
    const tx = build(negative.purchase, account, profile)
    assert.equal(tx.signatures.length, 0)
    const result = await server.simulateTransaction(tx)
    assert(rpc.Api.isSimulationError(result) && result.latestLedger >= ledger)
    requireThirdRejection(result.error)
    console.log('RPC simulation rejected the one-stroop order. No wallet signature, submission or fee.')
    phase = 'valid unsigned checkout simulation'
    const candidate = await simulate(purchase, digest, profile)
    assert(candidate.fresh[2])
    phase = 'saving opening balances without overwriting a previous run'
    writeFileSync(join(dir, baseline), JSON.stringify({ digest, negativeDigest, ...snapshot }),
      { flag: 'wx', flush: true, mode: 0o600 })
    console.log('Preflight only. Review in Studio and approve separately in the testnet wallet.')
    console.log({ digest, proposedFeeStroops: candidate.feeStroops, ledger: snapshot.ledger })
    return
  }

  phase = 'matching marker and the original applied transaction'
  const opening = JSON.parse(core.strictJson(read(baseline)))
  assert(opening.digest === digest && opening.negativeDigest === negativeDigest)
  assert(validMarker.state === 'matching' && opening.ledger < validMarker.ledger)
  const attempt = await lookup(order, txHash, digest)
  assert(attempt?.stage === 'confirmed' && attempt.ledger === validMarker.ledger)
  phase = 'exact balance changes, account creation, events and fee'
  const summary = paymentSummary(order, attempt, digest)
  assert(summary.transfers.length === 3 && summary.transfers[2].created)
  checkDeltas(purchase, opening.amounts, snapshot.amounts, summary.feeStroops)
  phase = 'locally authenticating the downloaded receipt'
  const bundle = read('receipt-' + txHash + '.json', 20 * 1024 * 1024)
  const proof = JSON.parse(core.verifySettlement(bytes, txHash, bundle, policy, validators))
  assert(proof.txHash === txHash && proof.ledger === attempt.ledger)
  console.log(JSON.stringify({ profile: profile.epoch, txHash, digest, marker: validMarker,
    closeTime: proof.closeTime, ...summary }, null, 2))
}

try {
  await run()
} catch {
  // Never echo raw RPC diagnostics, local files, or private assertion operands.
  console.error('Pilot incomplete during ' + phase + '. Check evidence and reconcile before considering any payment.')
  process.exitCode = 1
}
