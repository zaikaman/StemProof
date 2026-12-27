// Check independent Testnet pins, including the whole member list
// and every historical key supplied by the operator's settlement journal.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { hash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { TESTNET_ASSETS, TESTNET_XLM } from '../packages/stellar/src/assets.ts'
import { feePolicyFor } from '../packages/stellar/src/feePolicy.ts'

const { Address, Contract, Keypair, Networks, TransactionBuilder, authorizeEntry, rpc, scValToNative, xdr } =
  createRequire(new URL('../packages/stellar/package.json', import.meta.url))('@stellar/stellar-sdk')
const [file, phase, prior, target, signer, approval] = process.argv.slice(2)
const planBytes = readFileSync(file)
const plan = JSON.parse(planBytes)
const { root, members, council, history } = plan
assert.ok(phase === 'before' || phase === 'after', 'Expected before or after')
assert.match(prior, /^[a-f0-9]{64}$/)
assert.match(target, /^[a-f0-9]{64}$/)
assert.notEqual(prior, target)
assert.equal(plan.network, 'testnet')
assert.equal(plan.prior, prior)
assert.equal(plan.target, target)
assert.equal(council.length, 2)
assert.notEqual(council[0], council[1])
assert.ok(members.length >= 1 && members.length <= 8)
const fleet = [root, ...members]
assert.equal(new Set(fleet).size, fleet.length)
const before = phase === 'before'
const version = before ? 4 : 5
const expected = before ? prior : target
const server = new rpc.Server('https://soroban-testnet.stellar.org', { timeout: 15_000 })
const network = await server.getNetwork()
assert.equal(network.passphrase, Networks.TESTNET)
assert.equal(network.protocolVersion, 30)
const hex = bytes => Buffer.from(bytes).toString('hex')
const xdrKey = value => value.toXDR('base64')
const persistent = (id, key) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: new Address(id).toScAddress(), key, durability: xdr.ContractDataDurability.persistent,
}))
const instances = fleet.map(id => new Contract(id).getFootprint())
const reference = persistent(root, xdr.ScVal.scvExecutableTag('checkout'))
const keys = history.map(({ contract, type, account, id }) => {
  assert.ok(fleet.includes(contract) && ['Order', 'PqKey'].includes(type))
  assert.match(id, /^[a-f0-9]{64}$/)
  return persistent(contract, xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol(type), new Address(account).toScVal(), xdr.ScVal.scvBytes(Buffer.from(id, 'hex')),
  ]))
})
assert.equal(new Set(keys.map(xdrKey)).size, keys.length)
const orders = history.filter(row => row.type === 'Order').length
assert.ok(orders > 0 && keys.length > orders, 'Need both orders and registered keys')
const all = [...instances, reference, ...keys]
const values = new Map()
for (let offset = 0; offset < all.length; offset += 100) {
  const batch = all.slice(offset, offset + 100)
  const { entries, latestLedger } = await server.getLedgerEntries(...batch)
  assert.equal(entries.length, batch.length, 'Missing ledger entry')
  for (const row of entries) {
    assert.ok(row.liveUntilLedgerSeq > latestLedger, 'Restore expired entries before migration')
    assert.equal(row.val.type, 'contractData')
    const { contract, key, val } = row.val.value
    assert.equal(xdrKey(persistent(Address.fromScAddress(contract).toString(), key)), xdrKey(row.key))
    values.set(xdrKey(row.key), val)
  }
}
const get = key => values.get(xdrKey(key))
assert.equal(hex(scValToNative(get(reference))), expected)
for (const [i, key] of instances.entries()) {
  const { executable, storage } = get(key).value
  const field = (...parts) => scValToNative(storage.find(entry =>
    JSON.stringify(scValToNative(entry.key)) === JSON.stringify(parts)).val)
  assert.equal(field('SchemaVersion'), version)
  assert.equal(field('Native'), TESTNET_XLM.contractId)
  for (const asset of TESTNET_ASSETS) assert.equal(field('AllowedAsset', asset.contractId), true)
  if (i === 0) {
    assert.equal(executable.type, 'contractExecutableWasm')
    assert.equal(hex(executable.value.value), expected)
    assert.deepEqual(field('FleetMembers'), members)
    assert.deepEqual(field('FleetAdmin'), ['Council', ...council, members.length])
  } else {
    assert.equal(executable.type, 'contractExecutableExternalRef')
    assert.equal(Address.fromScAddress(executable.value.executableOwner).toString(), root)
    assert.equal(executable.value.tag.toString(), 'checkout')
    assert.deepEqual(field('FleetAdmin'), ['Member', root, i - 1])
  }
}
const records = keys.map((key, i) => {
  const record = history[i]
  const val = scValToNative(get(key))
  if (record.type === 'Order') {
    assert.equal(hex(val.digest), record.digest)
    assert.ok(val.ledger > 0)
  } else {
    assert.equal(val.length, 1312)
    assert.equal(hash('sha256', val), record.id)
  }
  return [xdrKey(key), xdrKey(get(key))]
})
const snapshot = JSON.stringify({ version, expected, orders, keys: records.length - orders, records })
if (before) {
  const policy = feePolicyFor('testnet')
  const args = [xdr.ScVal.scvBytes(Buffer.from(target, 'hex')), xdr.ScVal.scvBytes(Buffer.from('00000004' + prior, 'hex'))]
  const tx = new TransactionBuilder(await server.getAccount(council[0]), {
    fee: String(policy.inclusionFeeStroops), networkPassphrase: Networks.TESTNET,
  }).addOperation(new Contract(root).call('migrate_fleet', ...args)).setTimeout(180).build()
  const sim = await server.simulateTransaction(tx)
  assert.ok(rpc.Api.isSimulationSuccess(sim) && !sim.restorePreamble, 'Upgrade simulation failed')
  assert.equal(scValToNative(sim.result.retval), 5)
  assert.ok(BigInt(sim.minResourceFee) <= policy.maxResourceFeeStroops)
  // Only the contract instances, CAP-85 reference and authorization nonces may change.
  const checkWrites = simulation => {
    const writes = simulation.transactionData.build().resources.footprint.readWrite
    const isNonce = k => k.type === 'contractData' && k.value.key.type === 'scvLedgerKeyNonce'
    assert.deepEqual(writes.filter(k => !isNonce(k)).map(xdrKey).sort(),
      [...instances, reference].map(xdrKey).sort())
  }
  checkWrites(sim)
  const auth = sim.result.auth
  assert.equal(auth.length, 2)
  assert.equal(auth[0].credentials.type, 'sorobanCredentialsSourceAccount')
  assert.equal(auth[1].credentials.type, 'sorobanCredentialsAddressV2')
  assert.equal(Address.fromScAddress(auth[1].credentials.value.address).toString(), council[1])
  for (const { rootInvocation: invocation } of auth) {
    assert.equal(invocation.subInvocations.length, 0)
    const call = invocation.function.value
    assert.equal(Address.fromScAddress(call.contractAddress).toString(), root)
    assert.equal(call.functionName.toString(), 'migrate_fleet')
    assert.deepEqual(call.args.map(xdrKey), args.map(xdrKey))
  }
  if (signer) {
    assert.equal(hash('sha256', hash('sha256', planBytes).toUpperCase() + snapshot), approval)
    assert.match(signer, /^[A-Za-z0-9_-]{1,40}$/)
    // Testnet operator only. Keep the second key in this process and the CLI
    // child pipe. Never pass key material through arguments, logs or files.
    const child = spawnSync('stellar', ['keys', 'secret', signer], { windowsHide: true })
    assert.equal(child.status, 0, 'Could not load the second Testnet identity')
    const key = Keypair.fromSecret(child.stdout.toString().trim())
    child.stdout.fill(0)
    assert.equal(key.publicKey(), council[1])
    auth[1] = await authorizeEntry(auth[1], key, sim.latestLedger + 30, Networks.TESTNET)
    const ready = rpc.assembleTransaction(tx, sim).build()
    assert.ok(BigInt(ready.fee) <= policy.maxCombinedFeeStroops)
    const check = await server.simulateTransaction(ready, undefined, 'enforce')
    assert.ok(rpc.Api.isSimulationSuccess(check) && !check.restorePreamble, 'Council authorization failed')
    assert.equal(scValToNative(check.result.retval), 5)
    checkWrites(check)
    const final = rpc.assembleTransaction(ready, check).build()
    assert.ok(BigInt(final.fee) <= policy.maxCombinedFeeStroops)
    console.log(final.toXDR())
  }
}
if (!signer) console.log(snapshot)
