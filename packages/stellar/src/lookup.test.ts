import { afterEach, expect, it, vi } from 'vitest'
import { rpc, xdr, TransactionBuilder, Networks, SorobanDataBuilder } from '@stellar/stellar-sdk'
import capture from '../../../fixtures/receipts/a/capture.json'
import other from '../../../fixtures/receipts/b/capture.json'
import { purchase } from '../../../fixtures/receipts/a/order.json'
import type { SignedOrder } from './types.ts'
import { lookup, paymentSummary, validateApplied } from './lookup.ts'
import { marker } from './marker.ts'
import { recoverHash } from './recoverHash.ts'

const rpcMock = vi.hoisted(() => ({
  _getTransaction: vi.fn(), _getTransactions: vi.fn(), simulateTransaction: vi.fn(), _getLedgers: vi.fn(),
}))
vi.mock('./network.ts', async importOriginal => ({
  ...await importOriginal<typeof import('./network.ts')>(),
  rpcServer: () => rpcMock,
  checkNetwork: async () => 6249524,
}))
afterEach(() => vi.resetAllMocks())

const order: SignedOrder = { profile: 'testnet-p30-20261215', purchase, privateTerms: [] }
const digest = '98e59e42438097493e1170c31c945e58768f19c07ba89743a21e8de93f32ee84'
const row = { ...capture, txHash: capture.hash, feeBump: false, applicationOrder: 1, latestLedger: 6249524, oldestLedger: 6249500 }
const page = { latestLedger: 6249524, oldestLedger: 6249500, transactions: [row], cursor: 'next' }

it('matches saved operation, fee, events and ledger changes, never a borrowed result', async () => {
  rpcMock._getTransaction.mockResolvedValue(row)
  const attempt = await lookup(order, row.txHash, digest)
  expect(attempt?.stage).toBe('confirmed')
  expect(paymentSummary(order, attempt!, digest)).toEqual({
    feeStroops: capture.fee,
    transfers: purchase.items.map(({ slot, price, payee }) => ({ slot, price, payee, created: true })),
  })
  for (const change of [{ ledger: 1 }, { resultMetaXdr: other.resultMetaXdr },
    { resultXdr: other.resultXdr }, { feeStroops: '1' }, { stage: 'failed' as const }]) {
    expect(() => validateApplied(order, { ...attempt!, ...change }, digest)).toThrow()
  }
  expect(() => validateApplied(order, { ...attempt!, resultMetaXdr: null }, digest)).not.toThrow()
  expect(paymentSummary(order, { ...attempt!, resultMetaXdr: null }, digest).transfers).toEqual([])
})

it('withholds ambiguous, cancelled, stale, unrelated and inconsistent responses', async () => {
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

it('scans through the end of the exact ledger and refuses ambiguity or missing history', async () => {
  rpcMock._getTransactions.mockResolvedValueOnce(page)
    .mockResolvedValueOnce({ ...page, transactions: [{ ...row, ledger: row.ledger + 1 }] })
  expect((await recoverHash(order, digest, row.ledger))?.txHash).toBe(row.txHash)
  rpcMock._getTransactions.mockResolvedValue({ ...page, transactions: [row, row] })
  expect(await recoverHash(order, digest, row.ledger)).toBeNull()
  rpcMock._getTransactions.mockResolvedValue({ ...page, oldestLedger: row.ledger + 1 })
  expect(await recoverHash(order, digest, row.ledger)).toBeNull()
})

it('requires a successful settled simulation with no restoration and a matching ledger time', async () => {
  const tx = TransactionBuilder.fromXDR(capture.envelopeXdr, Networks.TESTNET).toEnvelope()
  const meta = xdr.TransactionMeta.fromXDR(capture.resultMetaXdr, 'base64')
  if (meta.type !== 'v4' || tx.type !== 'envelopeTypeTx' || tx.v1.tx.ext.type !== 'sorobanData') throw Error()
  const entry = meta.v4.operations[0]!.changes.find(c => c.type === 'ledgerEntryCreated' && c.created.data.type === 'contractData')
  if (entry?.type !== 'ledgerEntryCreated' || entry.created.data.type !== 'contractData') throw Error()
  const data = new SorobanDataBuilder().setReadOnly(tx.v1.tx.ext.sorobanData.resources.footprint.readWrite)
  const sim = { latestLedger: 6249524, transactionData: data, result: { retval: entry.created.data.contractData.val } }
  rpcMock.simulateTransaction.mockResolvedValue(sim)
  expect(await marker(order, digest)).toEqual({ state: 'matching', ledger: row.ledger })
  expect(await marker(order, '0'.repeat(64))).toEqual({ state: 'conflict' })
  rpcMock.simulateTransaction.mockResolvedValue({ ...sim, restorePreamble: { transactionData: data } })
  expect(await marker(order, digest)).toEqual({ state: 'unknown' })
  rpcMock.simulateTransaction.mockResolvedValue({ ...sim, result: { retval: xdr.ScVal.scvVoid() } })
  rpcMock._getLedgers.mockResolvedValue({ ledgers: [{ sequence: 6249524, ledgerCloseTime: '1797272000' }] })
  expect(await marker(order, digest)).toEqual({ state: 'absent', closeTime: 1797272000 })
  rpcMock._getLedgers.mockResolvedValue({ ledgers: [] })
  expect(await marker(order, digest)).toEqual({ state: 'unknown' })
})
