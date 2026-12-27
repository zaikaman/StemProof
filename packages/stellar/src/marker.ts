import { Account, Address, Contract, TransactionBuilder, nativeToScVal, rpc, scValToNative, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { assertProfile, contractKeys, readArchivedEntries, resolveProfile, rpcServer, verifiedDeployment } from './network.ts'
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
    return markerById(profile, order.purchase.payer, order.purchase.orderId, digest)
  } catch {
    return unknown
  }
}

// For absence-only checks pass null. Any existing marker then blocks a retry.
export async function markerById(
  profile: ReturnType<typeof resolveProfile>, payer: string, orderId: string, digest: string | null,
): Promise<MarkerResult> {
  try {
    assertProfile(profile)
    const { checkout } = profile
    if (!/^[a-f0-9]{64}$/.test(orderId) || (digest !== null && !/^[a-f0-9]{64}$/.test(digest))) return unknown
    const server = rpcServer(profile)
    const deployment = await verifiedDeployment(server, profile)
    const first = deployment.head.sequence
    const address = new Address(payer).toScVal()
    const id = nativeToScVal(Buffer.from(orderId, 'hex'))
    const operation = new Contract(checkout).call('settled', address, id)
    // This envelope is solely for simulation. A source account's sequence is
    // ignored by simulateTransaction and no authorization is requested.
    const tx = new TransactionBuilder(new Account(payer, '0'), {
      fee: '100', networkPassphrase: profile.networkPassphrase,
    }).addOperation(operation).setTimeout(60).build()
    const sim = await server.simulateTransaction(tx)
    if (!rpc.Api.isSimulationSuccess(sim) ||
        ('restorePreamble' in sim && sim.restorePreamble !== undefined) || !sim.result ||
        !Number.isInteger(sim.latestLedger) || sim.latestLedger < first) return unknown
    const archived = readArchivedEntries(sim.transactionData.build(), profile.protocol)
    const { instanceKey, codeKey } = contractKeys(profile)
    const orderKey = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
      contract: new Address(checkout).toScAddress(),
      key: xdr.ScVal.scvVec([nativeToScVal('Order', { type: 'symbol' }), address, id]),
      durability: xdr.ContractDataDurability.persistent,
    }))
    const orderB64 = orderKey.toXDR('base64')
    const instanceB64 = instanceKey.toXDR('base64')
    const codeB64 = codeKey.toXDR('base64')
    const archivedSet = new Set(archived.keys)
    const allowedReadWrite = new Set([orderB64, instanceB64, codeB64])
    // On Protocol 23+/30, readWrite may contain only automatically restored keys for this contract.
    if (sim.transactionData.getReadWrite().some(entry => {
      const encoded = entry.toXDR('base64')
      return !archivedSet.has(encoded) || !allowedReadWrite.has(encoded)
    })) return unknown
    if (archivedSet.has(instanceB64) !== (deployment.instance === 'archived') ||
        archivedSet.has(codeB64) !== (deployment.code === 'archived')) return unknown
    const consulted = sim.transactionData.getReadOnly().some(entry => entry.toXDR('base64') === orderB64) ||
      archivedSet.has(orderB64)
    if (!consulted) return unknown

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
