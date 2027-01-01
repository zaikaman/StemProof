import { TransactionBuilder, xdr } from '@stellar/stellar-sdk'

type EnvelopeLike = { toXDR(format: 'base64'): string }
type PhaseLike =
  | { type: 'v0Components'; value: Array<{ value: { txs: EnvelopeLike[] } }> }
  | { type: 'parallelTxsComponent'; value: { executionStages: EnvelopeLike[][][] } }

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Derive the public settlement transaction hash matching `orderId` from a ledger bundle. */
export function findSettlementTxHash(
  bundleBytes: Uint8Array,
  orderId: string,
  networkPassphrase: string,
): string {
  const bundle = JSON.parse(new TextDecoder().decode(bundleBytes)) as { transactions: string }
  const entry = xdr.TransactionHistoryEntry.fromXDR(bundle.transactions, 'base64')
  if (entry.ext.type !== 'generalizedTxSet') {
    throw new Error('Expected generalized transaction set in ledger bundle')
  }
  const phases = entry.ext.value.value.phases as unknown as PhaseLike[]
  const envelopes = phases.flatMap((phase) =>
    phase.type === 'v0Components'
      ? phase.value.flatMap((component) => component.value.txs)
      : phase.value.executionStages.flat(3),
  )
  for (const env of envelopes) {
    const tx = TransactionBuilder.fromXDR(env.toXDR('base64'), networkPassphrase)
    const op = tx.operations[0]
    if (op?.type === 'invokeHostFunction' && op.func?.type === 'hostFunctionTypeInvokeContract') {
      const arg = op.func.invokeContract.args[1]
      if (arg?.type === 'scvBytes' && bytesToHex(arg.bytes.value) === orderId) {
        return bytesToHex(tx.hash())
      }
    }
  }
  throw new Error(`Transaction for order ${orderId} not found in ledger bundle`)
}
