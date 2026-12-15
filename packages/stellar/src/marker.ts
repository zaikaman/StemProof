import { Account, Address, Contract, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { assertProfile, checkNetwork, resolveProfile, rpcServer } from './network.ts'
import type { SignedOrder } from './types.ts'

export type MarkerResult = { state: 'unknown' } | { state: 'conflict' } |
  { state: 'matching', ledger: number } | { state: 'absent', closeTime: number }

const unknown: MarkerResult = { state: 'unknown' }

/** A read-only simulation has no wallet side effects. Missing or archived
 * storage is inconclusive unless the exact persistent key was consulted. */
export async function marker(order: SignedOrder, digest: string): Promise<MarkerResult> {
  try {
    const profile = resolveProfile(order.profile)
    assertProfile(profile, order.purchase)
    const { payer, orderId, checkout } = order.purchase
    if (![orderId, digest].every(s => /^[a-f0-9]{64}$/.test(s))) return unknown
    const server = rpcServer(profile)
    const first = await checkNetwork(server, profile)
    const address = new Address(payer).toScVal()
    const id = nativeToScVal(Buffer.from(orderId, 'hex'))
    const operation = new Contract(checkout).call('settled', address, id)
    // This envelope is solely for simulation. A source account's sequence is
    // ignored by simulateTransaction and no authorization is requested.
    const tx = new TransactionBuilder(new Account(payer, '0'), {
      fee: '100', networkPassphrase: profile.networkPassphrase,
    }).addOperation(operation).setTimeout(60).build()
    const sim = await server.simulateTransaction(tx)
    if (!rpc.Api.isSimulationSuccess(sim) || 'restorePreamble' in sim || !sim.result ||
        !Number.isInteger(sim.latestLedger) || sim.latestLedger < first) return unknown
    const key = xdr.ScVal.scvVec([nativeToScVal('Order', { type: 'symbol' }), address, id])
    const target = new Address(checkout).toScAddress().toXDR('base64')
    if (sim.transactionData.getReadWrite().length || !sim.transactionData.getReadOnly().some(entry =>
      entry.type === 'contractData' && entry.contractData.durability.name === 'persistent' &&
      entry.contractData.contract.toXDR('base64') === target &&
      entry.contractData.key.toXDR('base64') === key.toXDR('base64'))) return unknown

    const value = sim.result.retval
    if (value.type === 'scvVoid') {
      // Use time at the simulation ledger. A subsequent ledger could include
      // the transaction even though this simulation observed an empty slot.
      const result = await server._getLedgers({ startLedger: sim.latestLedger, pagination: { limit: 1 } })
      const record = result.ledgers[0]
      const closeTime = Number(record?.ledgerCloseTime)
      if (record?.sequence !== sim.latestLedger || !Number.isSafeInteger(closeTime) || closeTime <= 0) return unknown
      return { state: 'absent', closeTime }
    }
    if (value.type !== 'scvMap' || value.map?.length !== 2) return unknown
    const [d, l] = value.map
    if (d?.key.type !== 'scvSymbol' || scValToNative(d.key) !== 'digest' ||
        d.val.type !== 'scvBytes' || d.val.bytes.value.length !== 32 ||
        l?.key.type !== 'scvSymbol' || scValToNative(l.key) !== 'ledger' || l.val.type !== 'scvU32') return unknown
    const ledger = l.val.u32
    if (ledger < profile.firstLedger || ledger > sim.latestLedger) return unknown
    return Buffer.from(d.val.bytes.value).toString('hex') === digest
      ? { state: 'matching', ledger } : { state: 'conflict' }
  } catch {
    return unknown
  }
}
