import { payoutTarget, orderAsset, USDC_ISSUER } from './assets.ts'
import { Asset, scValToNative, Address, FeeBumpTransaction, StrKey, Transaction, hash, nativeToScVal, xdr, type rpc } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import { inspect } from './inspect.ts'
import { assertProfile, resolveProfile, rpcServer, verifiedNetworkHead } from './network.ts'
import type { Attempt, Purchase, SignedOrder } from './types.ts'

function requireResult(valid: unknown): asserts valid {
  if (!valid) throw new Error('Inconsistent checkout result')
}

const symbol = (name: string) => nativeToScVal(name, { type: 'symbol' })
const bytes = (hex: string) => nativeToScVal(Buffer.from(hex, 'hex'))

function event(contract: string, topics: xdr.ScVal[], data: xdr.ScVal) {
  return new xdr.ContractEvent({
    ext: xdr.ExtensionPoint.v0(),
    contractId: new xdr.ContractId(StrKey.decodeContract(contract)),
    type: xdr.ContractEventType.contract,
    body: xdr.ContractEventBody.v0(new xdr.ContractEventV0({ topics, data })),
  })
}

// Compare the host's success commitment even in a portable snapshot missing
// metadata. A transaction status string alone cannot establish this binding.
function expectedResult(purchase: Purchase, digest: string) {
  const payer = new Address(purchase.payer).toScVal()
  const asset = orderAsset(purchase)
  const fields = (entries: Record<string, xdr.ScVal>) => xdr.ScVal.scvMap(
    Object.entries(entries).map(([key, val]) => new xdr.ScMapEntry({ key: symbol(key), val })))
  const events = purchase.items.filter(item => item.payee !== purchase.payer).map(item => {
    const { base } = payoutTarget(item.payee, item.payeeMuxId)
    const amount = nativeToScVal(BigInt(item.price), { type: 'i128' })
    return event(asset.contractId, [symbol('transfer'), payer, new Address(base).toScVal(),
      nativeToScVal(asset.symbol === 'USDC' ? 'USDC:' + USDC_ISSUER : 'native')],
      item.payeeMuxId == null ? amount : fields({ amount, to_muxed_id: xdr.ScVal.scvU64(BigInt(item.payeeMuxId)) }))
  })
  events.push(event(purchase.checkout, [symbol(purchase.asset ? 'settled_v4' : 'settled'), bytes(purchase.orderId)],
    purchase.asset ? fields({
      asset: new Address(purchase.asset).toScVal(),
      digest: bytes(digest),
      payee_mux_ids: xdr.ScVal.scvVec(purchase.items.map(i => i.payeeMuxId == null ? xdr.ScVal.scvVoid() : xdr.ScVal.scvU64(BigInt(i.payeeMuxId)))),
      settlement_mode: xdr.ScVal.scvU32(0),
    }) : bytes(digest)))
  return new xdr.InvokeHostFunctionSuccessPreImage({ returnValue: bytes(digest), events })
}

function balances(purchase: Purchase, changes: xdr.LedgerEntryChange[], ledger: number) {
  const before = new Map<string, bigint>()
  const after = new Map<string, bigint>()
  const created = new Set<string>()
  for (const change of changes) {
    if (
      change.type !== 'ledgerEntryCreated' &&
      change.type !== 'ledgerEntryState' &&
      change.type !== 'ledgerEntryUpdated'
    )
      continue
    const entry = change.value
    const asset = purchase.asset ?? purchase.nativeSac
    let key: string, balance: bigint
    if (entry.data.type === 'account' && asset === purchase.nativeSac) {
      key = StrKey.encodeEd25519PublicKey(entry.data.account.accountId.ed25519.value)
      balance = entry.data.account.balance
    } else if (entry.data.type === 'trustline' && asset !== purchase.nativeSac) {
      const line = entry.data.value
      if (line.asset.toXDR('base64') !== new Asset('USDC', USDC_ISSUER).toTrustLineXDRObject().toXDR('base64')) continue
      key = StrKey.encodeEd25519PublicKey(line.accountId.ed25519.value)
      balance = line.balance
    } else if (entry.data.type === 'contractData' && Address.fromScAddress(entry.data.value.contract).toString() === asset) {
      const parts = scValToNative(entry.data.value.key)
      if (!Array.isArray(parts) || parts[0] !== 'Balance' || typeof parts[1] !== 'string') continue
      key = parts[1]
      balance = scValToNative(entry.data.value.val).amount
      requireResult(typeof balance === 'bigint')
    } else continue
    const state = change.type === 'ledgerEntryState' ? before : after
    requireResult(!state.has(key) && (state === before || entry.lastModifiedLedgerSeq === ledger))
    state.set(key, balance)
    if (change.type === 'ledgerEntryCreated') created.add(key)
  }
  // Events bind individual licenses. The account ledger records one net change per wallet.
  const totals = new Map<string, bigint>()
  for (const item of purchase.items) {
    const base = payoutTarget(item.payee, item.payeeMuxId).base
    totals.set(base, (totals.get(base) ?? 0n) + BigInt(item.price))
  }
  return purchase.items.map(({ slot, payee: destination, price, payeeMuxId }) => {
    const payee = payoutTarget(destination, payeeMuxId).base
    if (payee === purchase.payer) {
      requireResult(price === '0')
      const beforeBalance = (before.get(payee) ?? 0n).toString()
      const afterBalance = (after.get(payee) ?? before.get(payee) ?? 0n).toString()
      return {
        slot,
        payee,
        price,
        created: false,
        before: beforeBalance,
        after: afterBalance,
      }
    }
    requireResult(created.has(payee) !== before.has(payee))
    requireResult(after.get(payee) === (before.get(payee) ?? 0n) + totals.get(payee)!)
    return {
      slot,
      payee: destination,
      price,
      created: created.has(payee),
      before: (before.get(payee) ?? 0n).toString(),
      after: after.get(payee)!.toString(),
    }
  })
}

export interface UnwrappedEnvelope {
  readonly isFeeBump: boolean
  readonly outerTxHash: string
  readonly innerTxHash: string
  readonly innerEnvelopeXdr: string
  readonly feePayer: string
  readonly maxFeeStroops: bigint
}

/** Unwrap a regular or fee-bump envelope strictly, returning outer/inner hashes and fee payer. */
export function unwrapEnvelope(envelopeXdr: string, passphrase: string): UnwrappedEnvelope {
  requireResult(typeof envelopeXdr === 'string' && envelopeXdr.length > 0 && envelopeXdr.length <= 5592408)
  const envelope = xdr.TransactionEnvelope.fromXDR(envelopeXdr, 'base64')
  requireResult(envelope.toXDR('base64') === envelopeXdr)
  if (envelope.type === 'envelopeTypeTx') {
    const tx = new Transaction(envelope, passphrase)
    const txHash = Buffer.from(tx.hash()).toString('hex')
    return {
      isFeeBump: false,
      outerTxHash: txHash,
      innerTxHash: txHash,
      innerEnvelopeXdr: envelopeXdr,
      feePayer: tx.source,
      maxFeeStroops: BigInt(tx.fee),
    }
  }
  if (envelope.type === 'envelopeTypeTxFeeBump') {
    const outer = envelope.value
    requireResult(outer.signatures.length > 0 && BigInt(outer.tx.fee) > 0n)
    requireResult(outer.tx.innerTx.type === 'envelopeTypeTx')
    const fb = new FeeBumpTransaction(envelope, passphrase)
    const outerTxHash = Buffer.from(fb.hash()).toString('hex')
    const innerTx = fb.innerTransaction
    const innerTxHash = Buffer.from(innerTx.hash()).toString('hex')
    return {
      isFeeBump: true,
      outerTxHash,
      innerTxHash,
      innerEnvelopeXdr: innerTx.toXDR(),
      feePayer: fb.feeSource,
      maxFeeStroops: BigInt(fb.fee),
    }
  }
  throw new Error('Unsupported transaction envelope type')
}

/** Provisional RPC details only. Offline readiness still requires a verified bundle. */
export function paymentSummary(
  order: Pick<SignedOrder, 'purchase' | 'profile'>,
  attempt: Attempt,
  digest: string,
) {
  const { ledger, resultXdr, resultMetaXdr, stage, feeStroops } = attempt
  const profile = resolveProfile(order.profile)
  const unwrapped = unwrapEnvelope(attempt.envelopeXdr, profile.networkPassphrase)
  const tx = inspect(order.purchase, unwrapped.innerEnvelopeXdr, profile)
  const outerTxHash = unwrapped.isFeeBump ? unwrapped.outerTxHash : tx.txHash
  const innerTxHash = unwrapped.isFeeBump ? unwrapped.innerTxHash : tx.txHash
  requireResult(
    outerTxHash === attempt.txHash &&
      tx.sequence === attempt.sequence &&
      tx.minTime === attempt.minTime &&
      tx.maxTime === attempt.maxTime &&
      (attempt.feeBump === undefined || attempt.feeBump === unwrapped.isFeeBump) &&
      (attempt.outerTxHash === undefined || attempt.outerTxHash === outerTxHash) &&
      (attempt.innerTxHash === undefined || attempt.innerTxHash === innerTxHash),
  )
  requireResult(ledger && Number.isInteger(ledger) && ledger >= profile.firstLedger && ledger <= 0xffffffff)
  requireResult(/^[a-f0-9]{64}$/.test(digest) && resultXdr && resultXdr.length <= 5592408)
  const result = xdr.TransactionResult.fromXDR(resultXdr, 'base64')
  const maxFee = unwrapped.isFeeBump ? unwrapped.maxFeeStroops : BigInt(tx.feeStroops)
  requireResult(
    result.toXDR('base64') === resultXdr &&
      result.feeCharged >= 0n &&
      result.feeCharged.toString() === feeStroops &&
      result.feeCharged <= maxFee,
  )
  let opResults: xdr.OperationResult[]
  if (unwrapped.isFeeBump) {
    requireResult(
      (stage === 'confirmed' && result.result.type === 'txFeeBumpInnerSuccess') ||
        (stage === 'failed' && result.result.type === 'txFeeBumpInnerFailed'),
    )
    const innerPair = result.result.value
    requireResult(Buffer.from(innerPair.transactionHash.value).toString('hex') === innerTxHash)
    const innerApplied = innerPair.result.result
    requireResult(
      (stage === 'confirmed' && innerApplied.type === 'txSuccess') ||
        (stage === 'failed' && innerApplied.type === 'txFailed'),
    )
    opResults = innerApplied.results
  } else {
    const applied = result.result
    requireResult(
      (stage === 'confirmed' && applied.type === 'txSuccess') ||
        (stage === 'failed' && applied.type === 'txFailed'),
    )
    opResults = applied.results
  }
  const op = opResults[0]
  requireResult(opResults.length === 1 && op?.type === 'opInner' && op.tr.type === 'invokeHostFunction')
  const invocation = op.tr.invokeHostFunctionResult
  const expected = expectedResult(order.purchase, digest).toXDR()
  if (stage === 'confirmed') {
    requireResult(
      invocation.type === 'invokeHostFunctionSuccess' &&
        Buffer.from(invocation.success.value).equals(Buffer.from(hash(expected))),
    )
  } else {
    requireResult(invocation.type !== 'invokeHostFunctionSuccess')
  }
  if (resultMetaXdr === null) return { feeStroops, transfers: [] }
  requireResult(resultMetaXdr.length <= 5592408)
  const meta = xdr.TransactionMeta.fromXDR(resultMetaXdr, 'base64')
  requireResult(meta.type === 'v4' && meta.toXDR('base64') === resultMetaXdr)
  const { operations, sorobanMeta } = meta.v4
  if (stage === 'failed') {
    requireResult(!operations.length && !sorobanMeta?.returnValue)
    return { feeStroops, transfers: [] }
  }
  const operation = operations[0]
  requireResult(operation && operations.length === 1 && sorobanMeta?.returnValue)
  const actual = new xdr.InvokeHostFunctionSuccessPreImage({
    returnValue: sorobanMeta.returnValue,
    events: operation.events,
  })
  requireResult(Buffer.from(expected).equals(Buffer.from(actual.toXDR())))
  return { feeStroops, transfers: balances(order.purchase, operation.changes, ledger) }
}

export function validateApplied(
  order: Pick<SignedOrder, 'purchase' | 'profile'>,
  attempt: Attempt,
  digest: string,
): void {
  paymentSummary(order, attempt, digest)
}

export function appliedAttempt(
  order: Pick<SignedOrder, 'purchase' | 'profile'>,
  row: rpc.Api.RawGetTransactionResponse | rpc.Api.RawTransactionInfo,
  digest: string,
): Attempt {
  const { txHash, envelopeXdr, resultXdr, resultMetaXdr, ledger, status } = row
  requireResult(status === 'SUCCESS' || status === 'FAILED')
  requireResult(envelopeXdr && ledger && resultXdr && resultMetaXdr && resultXdr.length <= 5592408)
  const profile = resolveProfile(order.profile)
  const unwrapped = unwrapEnvelope(envelopeXdr, profile.networkPassphrase)
  requireResult(row.feeBump === unwrapped.isFeeBump)
  const tx = inspect(order.purchase, unwrapped.innerEnvelopeXdr, profile)
  const outerTxHash = unwrapped.isFeeBump ? unwrapped.outerTxHash : tx.txHash
  const innerTxHash = unwrapped.isFeeBump ? unwrapped.innerTxHash : tx.txHash
  requireResult(outerTxHash === txHash)
  const { sequence, minTime, maxTime } = tx
  const attempt: Attempt = {
    txHash,
    sequence,
    minTime,
    maxTime,
    ledger,
    envelopeXdr,
    resultXdr,
    resultMetaXdr,
    stage: status === 'SUCCESS' ? 'confirmed' : 'failed',
    feeStroops: xdr.TransactionResult.fromXDR(resultXdr, 'base64').feeCharged.toString(),
    feeBump: unwrapped.isFeeBump,
    outerTxHash,
    innerTxHash,
    feePayer: unwrapped.isFeeBump ? unwrapped.feePayer : order.purchase.payer,
  }
  validateApplied(order, attempt, digest)
  return attempt
}

// Race cancellation against every read. The SDK additionally enforces a
// transport timeout. A late read cannot mutate the journal or initiate a send.
function cancellable<T>(read: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    read.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
    if (signal.aborted) abort()
  })
}

export async function lookup(
  order: Pick<SignedOrder, 'purchase' | 'profile'>,
  txHash: string,
  digest: string,
  signal?: AbortSignal,
): Promise<Attempt | null> {
  try {
    const timeout = AbortSignal.timeout(20000)
    const stop = signal ? AbortSignal.any([signal, timeout]) : timeout
    stop.throwIfAborted()
    requireResult(/^[a-f0-9]{64}$/.test(txHash))
    const profile = resolveProfile(order.profile)
    assertProfile(profile, order.purchase)
    const server = rpcServer(profile)
    const first = (await cancellable(verifiedNetworkHead(server, profile), stop)).sequence
    for (const delay of [0, 750, 1500, 3000]) {
      if (delay) await cancellable(new Promise((resolve) => setTimeout(resolve, delay)), stop)
      stop.throwIfAborted()
      const row = await cancellable(server._getTransaction(txHash), stop)
      requireResult(row.txHash === txHash)
      if (row.status === 'NOT_FOUND') continue
      requireResult(
        row.latestLedger >= first &&
          row.ledger &&
          row.ledger >= row.oldestLedger &&
          row.ledger <= row.latestLedger,
      )
      return appliedAttempt(order, row, digest)
    }
  } catch {
    // Malformed, unavailable, stale and cancelled reads are all inconclusive.
  }
  return null
}
