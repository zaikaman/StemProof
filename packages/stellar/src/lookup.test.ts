import index from '../../../fixtures/index.json'
import { afterEach, expect, it, vi } from 'vitest'
import { Address, FeeBumpTransaction, Keypair, rpc, xdr, TransactionBuilder, Networks, SorobanDataBuilder, nativeToScVal } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import capture from '../../../fixtures/receipts/a/capture.json'
import other from '../../../fixtures/receipts/b/capture.json'
import { purchase } from '../../../fixtures/receipts/a/order.json'
import { contractKeys, resolveProfile } from './network.ts'
import type { SignedOrder } from './types.ts'
import { lookup, paymentSummary, validateApplied } from './lookup.ts'
import { marker } from './marker.ts'
import { recoverHash } from './recoverHash.ts'

const rpcMock = vi.hoisted(() => ({
  _getTransaction: vi.fn(), _getTransactions: vi.fn(), simulateTransaction: vi.fn(), _getLedgers: vi.fn(),
  verifiedDeployment: vi.fn(),
  verifiedNetworkHead: vi.fn(),
}))
vi.mock('./network.ts', async importOriginal => ({
  ...await importOriginal<typeof import('./network.ts')>(),
  rpcServer: () => rpcMock,
  verifiedDeployment: rpcMock.verifiedDeployment,
  verifiedNetworkHead: rpcMock.verifiedNetworkHead,
}))
afterEach(() => vi.resetAllMocks())

const order: SignedOrder = { profile: 'testnet-p30-20261218-v2-1', purchase, privateTerms: [] }
const profile = resolveProfile(order.profile)
const digest = index.artifacts.find(a=>a.parentEdition)!.cli!.orderDigest
const row = { ...capture, txHash: capture.hash, feeBump: false, applicationOrder: 1, latestLedger: capture.ledger+1, oldestLedger: capture.ledger-20 }
const page = { latestLedger: capture.ledger+1, oldestLedger: capture.ledger-20, transactions: [row], cursor: 'next' }

it('matches saved operation, fee, events and ledger changes independently of contract lifetime', async () => {
  rpcMock.verifiedNetworkHead.mockResolvedValue({ sequence: capture.ledger+1 })
  rpcMock._getTransaction.mockResolvedValue(row)
  const attempt = await lookup(order, row.txHash, digest)
  expect(rpcMock.verifiedDeployment).not.toHaveBeenCalled()
  expect(attempt?.stage).toBe('confirmed')
  expect(paymentSummary(order, attempt!, digest)).toEqual({
    feeStroops: capture.fee,
    transfers: purchase.items.map(({ slot, price, payee }) => expect.objectContaining({ slot, price, payee, created: false })),
  })
  for(const t of paymentSummary(order,attempt!,digest).transfers)expect(BigInt(t.after)-BigInt(t.before)).toBe(BigInt(t.price))
  for (const change of [{ ledger: 1 }, { resultMetaXdr: other.resultMetaXdr },
    { resultXdr: other.resultXdr }, { feeStroops: '1' }, { stage: 'failed' as const }]) {
    expect(() => validateApplied(order, { ...attempt!, ...change }, digest)).toThrow()
  }
  expect(() => validateApplied(order, { ...attempt!, resultMetaXdr: null }, digest)).not.toThrow()
  expect(paymentSummary(order, { ...attempt!, resultMetaXdr: null }, digest).transfers).toEqual([])
})

it('withholds ambiguous, cancelled, stale, unrelated and inconsistent responses', async () => {
  rpcMock.verifiedNetworkHead.mockResolvedValue({ sequence: capture.ledger+1 })
  const signal = AbortSignal.abort()
  expect(await lookup(order, row.txHash, digest, signal)).toBeNull()
  expect(rpcMock._getTransaction).not.toHaveBeenCalled()
  for (const change of [{ txHash: other.hash }, { envelopeXdr: other.envelopeXdr },
    { resultMetaXdr: other.resultMetaXdr }, { latestLedger: 1 }, { status: 'FAILED' }, { feeBump: true }]) {
    rpcMock._getTransaction.mockResolvedValue({ ...row, ...change })
    expect(await lookup(order, row.txHash, digest)).toBeNull()
  }
})

it('retains applied failure with a charged fee, never using NOT_FOUND as a failure', async () => {
  rpcMock.verifiedNetworkHead.mockResolvedValue({ sequence: capture.ledger+1 })
  const resultXdr = new xdr.TransactionResult({
    feeCharged: 123n, ext: xdr.TransactionResultExt.v0(),
    result: xdr.TransactionResultResult.txFailed([xdr.OperationResult.opInner(
      xdr.OperationResultTr.invokeHostFunction(xdr.InvokeHostFunctionResult.invokeHostFunctionTrapped())
    )]),
  }).toXDR('base64')
  const meta = xdr.TransactionMeta.fromXDR(row.resultMetaXdr, 'base64')
  if (meta.type !== 'v4') throw Error()
  const failure = xdr.TransactionMeta.v4(new xdr.TransactionMetaV4({ ...meta.v4, operations: [], sorobanMeta: null }))
  rpcMock._getTransaction.mockResolvedValueOnce({ status: rpc.Api.GetTransactionStatus.NOT_FOUND, txHash: row.txHash })
    .mockResolvedValue({ ...row, status: 'FAILED', resultXdr, resultMetaXdr: failure.toXDR('base64') })
  expect(await lookup(order, row.txHash, digest)).toMatchObject({ stage: 'failed', feeStroops: '123' })
  expect(rpcMock._getTransaction).toHaveBeenCalledTimes(2)
})

it('scans through the end of the exact ledger independently of contract lifetime and refuses ambiguity or missing history', async () => {
  rpcMock.verifiedNetworkHead.mockResolvedValue({ sequence: capture.ledger+1 })
  rpcMock._getTransactions.mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...page, transactions: [{ ...row, ledger: row.ledger + 1 }] })
  expect((await recoverHash(order, digest, row.ledger))?.txHash).toBe(row.txHash)
  expect(rpcMock.verifiedDeployment).not.toHaveBeenCalled()
  rpcMock._getTransactions.mockResolvedValue({ ...page, transactions: [row, row] })
  expect(await recoverHash(order, digest, row.ledger)).toBeNull()
  rpcMock._getTransactions.mockResolvedValue({ ...page, oldestLedger: row.ledger + 1 })
  expect(await recoverHash(order, digest, row.ledger)).toBeNull()
})

it('supports active and Protocol 30 auto-restored settled simulations while rejecting unsafe footprints or restorePreamble', async () => {
  const tx = TransactionBuilder.fromXDR(capture.envelopeXdr, Networks.TESTNET).toEnvelope()
  const meta = xdr.TransactionMeta.fromXDR(capture.resultMetaXdr, 'base64')
  if (meta.type !== 'v4' || tx.type !== 'envelopeTypeTx' || tx.v1.tx.ext.type !== 'sorobanData') throw Error()
  const entry = meta.v4.operations[0]!.changes.find(c => c.type === 'ledgerEntryCreated' && c.created.data.type === 'contractData')
  if (entry?.type !== 'ledgerEntryCreated' || entry.created.data.type !== 'contractData') throw Error()
  const { instanceKey, codeKey } = contractKeys(profile)
  const orderKey = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(purchase.checkout).toScAddress(),
    key: xdr.ScVal.scvVec([nativeToScVal('Order', { type: 'symbol' }), new Address(purchase.payer).toScVal(), nativeToScVal(Buffer.from(purchase.orderId, 'hex'))]),
    durability: xdr.ContractDataDurability.persistent,
  }))
  const withArchived = (readOnly: xdr.LedgerKey[], readWrite: xdr.LedgerKey[], indices: number[]) => {
    const base = new SorobanDataBuilder().setReadOnly(readOnly).setReadWrite(readWrite).build()
    return new SorobanDataBuilder(new xdr.SorobanTransactionData({
      ...base,
      ext: indices.length
        ? xdr.SorobanTransactionDataExt.resourceExt(new xdr.SorobanResourcesExtV0({ archivedSorobanEntries: indices }))
        : xdr.SorobanTransactionDataExt.v0(),
    }))
  }
  const activeData = withArchived([orderKey], [], [])
  const sim = { latestLedger: capture.ledger+1, transactionData: activeData, result: { retval: entry.created.data.contractData.val } }
  rpcMock.verifiedDeployment.mockResolvedValue({ head: { sequence: capture.ledger+1 }, instance: 'active', code: 'active', archivedEntries: [] })
  rpcMock.simulateTransaction.mockResolvedValue(sim)
  expect(await marker(order, digest)).toEqual({ state: 'matching', ledger: row.ledger })
  expect(await marker(order, '0'.repeat(64))).toEqual({ state: 'conflict' })
  rpcMock.simulateTransaction.mockResolvedValue({ ...sim, restorePreamble: { transactionData: activeData } })
  expect(await marker(order, digest)).toEqual({ state: 'unknown' })
  rpcMock.simulateTransaction.mockResolvedValue({ ...sim, restorePreamble: undefined })
  expect(await marker(order, digest)).toEqual({ state: 'matching', ledger: row.ledger })
  rpcMock.simulateTransaction.mockResolvedValue({ ...sim, result: { retval: xdr.ScVal.scvVoid() } })
  rpcMock._getLedgers.mockResolvedValue({ ledgers: [{ sequence: capture.ledger+1, ledgerCloseTime: '1797272000' }] })
  expect(await marker(order, digest)).toEqual({ state: 'absent', closeTime: 1797272000 })
  rpcMock._getLedgers.mockResolvedValue({ ledgers: [] })
  expect(await marker(order, digest)).toEqual({ state: 'unknown' })

  // Archived contract instance + code + archived order key
  rpcMock.verifiedDeployment.mockResolvedValue({ head: { sequence: capture.ledger+1 }, instance: 'archived', code: 'archived', archivedEntries: ['instance', 'code'] })
  rpcMock.simulateTransaction.mockResolvedValue({
    ...sim,
    transactionData: withArchived([], [orderKey, instanceKey, codeKey], [0, 1, 2]),
  })
  expect(await marker(order, digest)).toEqual({ state: 'matching', ledger: row.ledger })
  expect(await marker(order, '0'.repeat(64))).toEqual({ state: 'conflict' })

  // Archived contract instance + code + absent order key
  rpcMock._getLedgers.mockResolvedValue({ ledgers: [{ sequence: capture.ledger+1, ledgerCloseTime: '1797272000' }] })
  rpcMock.simulateTransaction.mockResolvedValue({
    ...sim,
    result: { retval: xdr.ScVal.scvVoid() },
    transactionData: withArchived([orderKey], [instanceKey, codeKey], [0, 1]),
  })
  expect(await marker(order, digest)).toEqual({ state: 'absent', closeTime: 1797272000 })

  // Reject non-archived readWrite entry
  rpcMock.simulateTransaction.mockResolvedValue({
    ...sim,
    transactionData: withArchived([], [orderKey, instanceKey, codeKey], [1, 2]),
  })
  expect(await marker(order, digest)).toEqual({ state: 'unknown' })

  // Reject unexpected readWrite key even when listed in archivedSorobanEntries
  const otherKey = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(purchase.checkout).toScAddress(),
    key: nativeToScVal('Other', { type: 'symbol' }),
    durability: xdr.ContractDataDurability.persistent,
  }))
  rpcMock.simulateTransaction.mockResolvedValue({
    ...sim,
    transactionData: withArchived([orderKey], [instanceKey, codeKey, otherKey], [0, 1, 2]),
  })
  expect(await marker(order, digest)).toEqual({ state: 'unknown' })

  // Reject archival state mismatch against verifiedDeployment
  rpcMock.simulateTransaction.mockResolvedValue({
    ...sim,
    transactionData: activeData,
  })
  expect(await marker(order, digest)).toEqual({ state: 'unknown' })

  // Reject missing order key consultation
  rpcMock.simulateTransaction.mockResolvedValue({
    ...sim,
    transactionData: withArchived([], [instanceKey, codeKey], [0, 1]),
  })
  expect(await marker(order, digest)).toEqual({ state: 'unknown' })
})

it('reconciles fee-bump wrapped settlements via lookup and paginated recoverHash', async () => {
  const sponsor = Keypair.random()
  const inner = TransactionBuilder.fromXDR(capture.envelopeXdr, Networks.TESTNET)
  if (inner instanceof FeeBumpTransaction) throw Error('Expected inner tx')
  const innerHash = Buffer.from(inner.hash()).toString('hex')
  const innerResult = xdr.TransactionResult.fromXDR(capture.resultXdr, 'base64')
  const outerFee = (BigInt(inner.fee) + 200n).toString()
  const fb = TransactionBuilder.buildFeeBumpTransaction(sponsor, outerFee, inner, Networks.TESTNET)
  fb.sign(sponsor)
  const outerHash = Buffer.from(fb.hash()).toString('hex')
  const fbResultXdr = new xdr.TransactionResult({
    feeCharged: innerResult.feeCharged + 100n,
    ext: xdr.TransactionResultExt.v0(),
    result: xdr.TransactionResultResult.txFeeBumpInnerSuccess(
      new xdr.InnerTransactionResultPair({
        transactionHash: new xdr.Hash(inner.hash()),
        result: new xdr.InnerTransactionResult({
          feeCharged: innerResult.feeCharged,
          result: xdr.InnerTransactionResultResult.txSuccess(
            innerResult.result.type === 'txSuccess' ? innerResult.result.results : [],
          ),
          ext: xdr.InnerTransactionResultExt.v0(),
        }),
      }),
    ),
  }).toXDR('base64')
  const fbRow = {
    ...row,
    txHash: outerHash,
    feeBump: true,
    envelopeXdr: fb.toXDR(),
    resultXdr: fbResultXdr,
  }

  rpcMock.verifiedNetworkHead.mockResolvedValue({ sequence: capture.ledger + 1 })
  rpcMock._getTransaction.mockResolvedValue(fbRow)
  const attempt = await lookup(order, outerHash, digest)
  expect(attempt).toMatchObject({
    stage: 'confirmed',
    txHash: outerHash,
    outerTxHash: outerHash,
    innerTxHash: innerHash,
    feeBump: true,
    feePayer: sponsor.publicKey(),
    feeStroops: String(innerResult.feeCharged + 100n),
  })
  expect(paymentSummary(order, attempt!, digest).transfers).toHaveLength(3)

  // Reject fee-bump envelope if RPC flag claims feeBump: false.
  rpcMock._getTransaction.mockResolvedValue({ ...fbRow, feeBump: false })
  expect(await lookup(order, outerHash, digest)).toBeNull()

  // Paginated recoverHash skips unrelated tx on page 1 and finds fee-bump settlement on page 2.
  rpcMock._getTransactions
    .mockResolvedValueOnce({ ...page, transactions: [{ ...row, txHash: other.hash, envelopeXdr: other.envelopeXdr }], cursor: 'p1' })
    .mockResolvedValueOnce({ ...page, transactions: [fbRow], cursor: 'p2' })
    .mockResolvedValueOnce({ ...page, transactions: [{ ...fbRow, ledger: fbRow.ledger + 1 }], cursor: 'p3' })
  const recovered = await recoverHash(order, digest, fbRow.ledger)
  expect(recovered?.outerTxHash).toBe(outerHash)
  expect(recovered?.innerTxHash).toBe(innerHash)
})
