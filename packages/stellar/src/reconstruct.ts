import { Address, FeeBumpTransaction, hash, Transaction, TransactionBuilder, xdr } from '@stellar/stellar-sdk/base'
import { Buffer } from 'buffer'
import { ARRANGEMENT_V4_SA, CATALOG } from './deployment.ts'

/** Public fields common to RPC capture and the producer's private recovery journal. */
export interface EvidenceRecord {
  txHash: string
  ledger: number | null
  envelopeXdr: string
  resultXdr: string | null
  resultMetaXdr: string | null
}

const maxProof = 20 << 20
function checked(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

function decoded<T extends { toXDR(format: 'base64'): string }>(
  value: string | null, decode: (input: string) => T,
) {
  checked(typeof value === 'string' && value.length && value.length <= 4 * Math.ceil((4 << 20) / 3)
    && Buffer.byteLength(value, 'base64') <= 4 << 20, 'Missing or oversized XDR')
  const result = decode(value)
  checked(result.toXDR('base64') === value, 'Noncanonical XDR')
  return result
}

/** Decode committed operation events only. Neither diagnostics nor fee events are claims. */
export function checkoutLayout(name: string, args: readonly xdr.ScVal[]) {
  const unified = name === 'checkout_v4' && args.length === 8
  const hybrid = name === 'checkout_v4' && args.length === 4
  checked(unified || hybrid || (name === 'checkout' && args.length === 3), 'Unexpected checkout arguments')
  const items = args[unified ? 4 : 2]
  checked(items?.type === 'scvVec' && items.vec && items.vec.length >= 1 && items.vec.length <= 16, 'Invalid item vector')
  if (unified || hybrid) {
    const keys = args[unified ? 5 : 3]
    checked(keys?.type === 'scvVec' && keys.vec && keys.vec.length <= items.vec.length &&
      keys.vec.every(k => k.type === 'scvBytes' && k.bytes.value.length === 1312), 'Invalid inline keys')
  }
  let asset: string | undefined
  if (unified) {
    checked(args[2]?.type === 'scvAddress' && args[3]?.type === 'scvU32' &&
      args.slice(6).every(p => p.type === 'scvVoid' || p.type === 'scvBytes'), 'Invalid settlement arguments')
    asset = Address.fromScAddress(args[2].address).toString()
    checked(asset.startsWith('C'), 'Invalid settlement asset')
  }
  return { items: items.vec, asset }
}

export function invocationEvidence(saved: EvidenceRecord, passphrase: string) {
  const { ledger, txHash, envelopeXdr, resultXdr, resultMetaXdr } = saved
  checked(ledger && Number.isInteger(ledger) && ledger > 0 && ledger < 0xffffffff, 'Invalid ledger')
  const envelope = decoded(envelopeXdr, value => xdr.TransactionEnvelope.fromXDR(value, 'base64'))
  const outer = TransactionBuilder.fromXDR(envelope.toXDR('base64'), passphrase)
  const isFeeBump = outer instanceof FeeBumpTransaction
  checked(Buffer.from(outer.hash()).toString('hex') === txHash, 'Wrong network or hash')
  const tx = isFeeBump ? outer.innerTransaction : outer
  checked(tx instanceof Transaction, 'Unsupported invocation')
  const innerTxHash = Buffer.from(tx.hash()).toString('hex')
  const feePayer = isFeeBump ? outer.feeSource : tx.source
  const op = tx.operations[0]
  checked(tx.operations.length === 1 && op?.type === 'invokeHostFunction' && !op.source
    && op.func.type === 'hostFunctionTypeInvokeContract' && tx.memo.type === 'none', 'Unsupported invocation')
  const call = op.func.invokeContract
  const { items, asset } = checkoutLayout(call.functionName.toString(), call.args)
  const checkout = Address.fromScAddress(call.contractAddress).toString()
  checked(call.args[0]?.type === 'scvAddress' && call.args[1]?.type === 'scvBytes'
    && call.args[1].bytes.value.length === 32, 'Unexpected checkout arguments')
  const buyer = Address.fromScAddress(call.args[0].address).toString()
  // Smart-account deployments accept a contract buyer with a separate fee source.
  checked(buyer === tx.source || (asset && buyer.startsWith('C') &&
    (checkout === CATALOG.checkout || checkout === ARRANGEMENT_V4_SA.checkout) &&
    passphrase === CATALOG.networkPassphrase),
  'Unexpected checkout buyer')
  let paidCount = 0
  for (const item of items) {
    checked(item.type === 'scvMap' && item.map, 'Unexpected checkout item')
    const payeeEntry = item.map.find(
      entry => entry.key.type === 'scvSymbol' && entry.key.sym.toString() === 'payee',
    )
    checked(payeeEntry?.val.type === 'scvAddress', 'Unexpected checkout payee')
    if (Address.fromScAddress(payeeEntry.val.address).toString() !== buyer) paidCount++
  }
  checked(paidCount >= 1 && paidCount <= items.length, 'Unexpected paid item count')
  const result = decoded(resultXdr, value => xdr.TransactionResult.fromXDR(value, 'base64'))
  checked(result.feeCharged >= 0n, 'Missing successful transaction result')
  let operation: xdr.OperationResult | undefined
  if (isFeeBump) {
    checked(result.result.type === 'txFeeBumpInnerSuccess', 'Missing successful fee-bump result')
    const innerPair = result.result.value
    checked(Buffer.from(innerPair.transactionHash.value).toString('hex') === innerTxHash, 'Inner hash mismatch')
    checked(innerPair.result.result.type === 'txSuccess' && innerPair.result.result.results.length === 1,
      'Missing successful inner transaction result')
    operation = innerPair.result.result.results[0]
  } else {
    checked(result.result.type === 'txSuccess' && result.result.results.length === 1,
      'Missing successful transaction result')
    operation = result.result.results[0]
  }
  checked(operation?.type === 'opInner' && operation.tr.type === 'invokeHostFunction'
    && operation.tr.invokeHostFunctionResult.type === 'invokeHostFunctionSuccess', 'Missing invocation result')
  const meta = decoded(resultMetaXdr, value => xdr.TransactionMeta.fromXDR(value, 'base64'))
  checked(meta.type === 'v4' && meta.v4.operations.length === 1, 'Unsupported transaction metadata')
  const events = meta.v4.operations[0]!.events
  const returnValue = meta.v4.sorobanMeta?.returnValue
  checked(events.length === paidCount + 1 && events.every(event => event.type.name === 'contract')
    && returnValue?.type === 'scvBytes' && returnValue.bytes.value.length === 32, 'Incomplete checkout metadata')
  const preimage = new xdr.InvokeHostFunctionSuccessPreImage({ events, returnValue })
  checked(Buffer.from(hash(preimage.toXDR())).toString('hex') === operation.tr.invokeHostFunctionResult.success.toXDR('hex'),
    'Return value or events conflict with the result')
  return {
    checkout,
    feeStroops: result.feeCharged.toString(),
    feeBump: isFeeBump,
    outerTxHash: txHash,
    innerTxHash,
    feePayer,
    claim: {
      kind: 'invocation', tx_hash: txHash, op_index: 0, return_value: returnValue.toXDR('base64'),
      events: events.map(event => event.toXDR('base64')),
    },
  }
}

/**
 * Reconstruct from exnode --ledger N --tx HASH --txset, or check an ordinary
 * invocation bundle against the same saved metadata. The output is untrusted
 * until the shared Rust verifier authenticates the complete N/N+1 proof.
 */
export function reconstruct(archiveJson: string, saved: EvidenceRecord, passphrase: string,
  mode: 'transaction' | 'invocation' = 'transaction'): string {
  checked(Buffer.byteLength(archiveJson) <= maxProof, 'Oversized archive')
  const bundle = JSON.parse(archiveJson)
  const fields = ['format', 'network', 'ledger', 'scp', 'next_scp', 'next_transactions', 'results', 'transactions', 'claims']
  checked(bundle?.format === 'externalize/bundle/v2' && bundle.network === passphrase
    && Object.keys(bundle).length === fields.length && fields.slice(0, -1).every(key =>
      typeof bundle[key] === 'string' && bundle[key].length)
    && Array.isArray(bundle.claims) && bundle.claims.length === 1, 'Incomplete or unsupported archive')
  const { claim } = invocationEvidence(saved, passphrase)
  const input = bundle.claims[0]
  checked(input?.kind === mode && input.tx_hash === saved.txHash, 'Wrong archive claim')
  if (mode === 'transaction') {
    checked(Object.keys(input).length === 2, 'Unexpected transaction claim fields')
  } else {
    checked(Object.keys(input).length === 5 && input.op_index === 0 && input.return_value === claim.return_value
      && JSON.stringify(input.events) === JSON.stringify(claim.events), 'Conflicting invocation')
  }
  // These two flat shapes have no nested objects besides the sole claim.
  checked((archiveJson.match(/"\s*:/g) ?? []).length === fields.length + Object.keys(input).length,
    'Ambiguous archive fields')
  const header = xdr.LedgerHeaderHistoryEntry.fromXDR(bundle.ledger, 'base64').header
  const results = xdr.TransactionHistoryResultEntry.fromXDR(bundle.results, 'base64')
  checked(header.ledgerVersion === 30 && header.ledgerSeq === saved.ledger && results.ledgerSeq === saved.ledger
    && xdr.TransactionHistoryEntry.fromXDR(bundle.transactions, 'base64').ledgerSeq === saved.ledger
    && xdr.TransactionHistoryEntry.fromXDR(bundle.next_transactions, 'base64').ledgerSeq === header.ledgerSeq + 1,
    'Archive ledger mismatch')
  const matches = results.txResultSet.results.filter(pair => pair.transactionHash.toXDR('hex') === saved.txHash)
  checked(matches.length === 1 && matches[0]!.result.toXDR('base64') === saved.resultXdr, 'Archive result mismatch')
  const output = JSON.stringify({ ...bundle, claims: [claim] })
  checked(Buffer.byteLength(output) <= maxProof, 'Oversized proof')
  return output
}
