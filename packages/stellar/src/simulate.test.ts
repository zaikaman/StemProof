import index from '../../../fixtures/index.json'
import { expect, test, vi } from 'vitest'
import { Address, Keypair, Networks, SorobanDataBuilder, Transaction, nativeToScVal, xdr } from '@stellar/stellar-sdk'
import { Buffer } from 'buffer'
import capture from '../../../fixtures/receipts/a/capture.json'
import { purchase } from '../../../fixtures/receipts/a/order.json'
import { contractKeys, resolveProfile } from './network.ts'
import { TESTNET_IDENTITY } from './identity.ts'
const TESTNET = resolveProfile(TESTNET_IDENTITY.epoch)
import { TESTNET_USDC, encodeTreasury, decodeTreasury, payoutTarget } from './assets.ts'
import { broadcast, checkFunding, simulate, preflight } from './simulate.ts'
import { inspect } from './inspect.ts'

const server = vi.hoisted(() => ({
  verifiedDeployment: vi.fn(),
  verifiedHead: vi.fn(),
  getLedgerEntries: vi.fn(),
  simulateTransaction: vi.fn(),
  sendTransaction: vi.fn(),
}))
vi.mock('./network.ts', async original => ({
  ...await original<typeof import('./network.ts')>(),
  rpcServer: () => server,
  verifiedDeployment: server.verifiedDeployment,
  verifiedHead: server.verifiedHead,
}))

function fixture() {
  const envelope = new Transaction(capture.envelopeXdr, Networks.TESTNET).toEnvelope()
  const meta = xdr.TransactionMeta.fromXDR(capture.resultMetaXdr, 'base64')
  if (envelope.type !== 'envelopeTypeTx' || envelope.value.tx.ext.type !== 'sorobanData' ||
      meta.type !== 'v4') throw Error('Missing fixture data')
  const sorobanData = envelope.value.tx.ext.value
  const { readWrite } = sorobanData.resources.footprint
  const payer = meta.value.operations[0]!.changes.find(c => c.type === 'ledgerEntryState')
  if (payer?.type !== 'ledgerEntryState') throw Error('Missing fixture payer')
  const retval = meta.value.sorobanMeta!.returnValue!
  const ledger = capture.ledger
  const head = { sequence: ledger, headerXdr: { ledgerSeq: ledger, ledgerVersion: 30, baseReserve: 5000000 } }
  const digest = index.artifacts.find(a => a.parentEdition)!.cli!.orderDigest
  const sim = {
    _parsed: true, latestLedger: ledger, transactionData: new SorobanDataBuilder(sorobanData),
    result: { retval, auth: [] }, minResourceFee: sorobanData.resourceFee.toString(),
  }
  return { envelope, sorobanData, readWrite, payer, retval, ledger, head, digest, sim }
}

test('simulation matches saved resources, and stops for restoration preamble, failed preflight, invalid authorization or fee', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(Number(purchase.items[0]!.validFrom) * 1000)
    const f = fixture()
    const run = () => simulate(purchase, f.digest, TESTNET)
    server.verifiedDeployment.mockResolvedValue({ head: f.head, instance: 'active', code: 'active', archivedEntries: [] })
    server.verifiedHead.mockResolvedValue(f.head)
    server.getLedgerEntries.mockImplementation((payerKey: xdr.LedgerKey) => {
      expect(f.readWrite.map(k => k.toXDR('base64'))).toContain(payerKey.toXDR('base64'))
      return { latestLedger: f.ledger, entries: [{ key: payerKey, val: f.payer.value.data }] }
    })
    server.simulateTransaction.mockResolvedValue(f.sim)
    await expect(run()).resolves.toMatchObject({
      digest: f.digest,
      feeStroops: String(f.envelope.value.tx.fee),
      fresh: [true, true, true],
      archivedSorobanEntries: [],
    })
    const candidate = await run()
    expect(candidate.availableStroops).toMatch(/^\d+$/)
    expect(await checkFunding(purchase, candidate, TESTNET)).toEqual({ ledger: f.ledger, availableStroops: candidate.availableStroops })
    await expect(checkFunding(purchase, { ...candidate, sequence: '0' }, TESTNET)).rejects.toThrow()
    for (const change of [
      { restorePreamble: { transactionData: f.sim.transactionData } },
      { restorePreamble: {} },
      { error: 'host error' },
      { latestLedger: 1 },
      { minResourceFee: '0' },
      { result: { retval: xdr.ScVal.scvVoid(), auth: [] } },
      { result: { retval: f.retval, auth: [{}, {}] } },
    ]) {
      server.simulateTransaction.mockResolvedValue({ ...f.sim, ...change })
      await expect(run()).rejects.toThrow()
    }
  } finally {
    vi.useRealTimers()
  }
})

test('automatic restoration preserves archivedSorobanEntries, includes restoration fee and rejects state drift or insufficient funds', async () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(Number(purchase.items[0]!.validFrom) * 1000)
    const f = fixture()
    const { instanceKey, codeKey } = contractKeys(TESTNET)
    const orderStorageKey = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
      contract: new Address(TESTNET.checkout).toScAddress(),
      key: xdr.ScVal.scvVec([nativeToScVal('Order', { type: 'symbol' }), new Address(purchase.payer).toScVal(), nativeToScVal(Buffer.from(purchase.orderId, 'hex'))]),
      durability: xdr.ContractDataDurability.persistent,
    }))
    const restorationFee = 8_879_948n
    const readWrite = [orderStorageKey, instanceKey, codeKey]
    const archivedData = new xdr.SorobanTransactionData({
      ...f.sorobanData,
      resources: new xdr.SorobanResources({ ...f.sorobanData.resources, footprint: new xdr.LedgerFootprint({ readOnly: [], readWrite }) }),
      resourceFee: restorationFee,
      ext: xdr.SorobanTransactionDataExt.resourceExt(new xdr.SorobanResourcesExtV0({ archivedSorobanEntries: [0, 1, 2] })),
    })
    const archivedSim = {
      ...f.sim,
      transactionData: new SorobanDataBuilder(archivedData),
      minResourceFee: restorationFee.toString(),
    }
    const payerEntry = xdr.LedgerEntryData.fromXDR(f.payer.value.data.toXDR('base64'), 'base64')
    if (payerEntry.type !== 'account') throw Error('Unexpected payer entry')

    server.verifiedDeployment.mockResolvedValue({
      head: f.head, instance: 'archived', code: 'archived', archivedEntries: ['instance', 'code'],
    })
    server.verifiedHead.mockResolvedValue(f.head)
    server.getLedgerEntries.mockImplementation((payerKey: xdr.LedgerKey) => ({
      latestLedger: f.ledger, entries: [{ key: payerKey, val: payerEntry }],
    }))
    server.simulateTransaction.mockResolvedValue(archivedSim)

    const candidate = await simulate(purchase, f.digest, TESTNET)
    expect(candidate.feeStroops).toBe(String(100n + restorationFee))
    expect(candidate.archivedSorobanEntries).toEqual([0, 1, 2])
    expect(inspect(purchase, candidate.envelopeXdr, TESTNET, false, candidate).archivedSorobanEntries).toEqual([0, 1, 2])

    // Funding check passes while archival state matches candidate.
    await expect(checkFunding(purchase, candidate, TESTNET)).resolves.toMatchObject({ ledger: f.ledger })

    // If deployment is restored before send, checkFunding rejects stale restoration metadata.
    server.verifiedDeployment.mockResolvedValueOnce({ head: f.head, instance: 'active', code: 'active', archivedEntries: [] })
    await expect(checkFunding(purchase, candidate, TESTNET)).rejects.toThrow(/ChangedTransaction/)

    // If an active deployment becomes archived before send, checkFunding rejects missing restoration metadata.
    server.verifiedDeployment.mockResolvedValueOnce({ head: f.head, instance: 'active', code: 'active', archivedEntries: [] })
    server.simulateTransaction.mockResolvedValueOnce(f.sim)
    const activeCandidate = await simulate(purchase, f.digest, TESTNET)
    server.verifiedDeployment.mockResolvedValueOnce({ head: f.head, instance: 'archived', code: 'archived', archivedEntries: ['instance', 'code'] })
    await expect(checkFunding(purchase, activeCandidate, TESTNET)).rejects.toThrow(/ChangedTransaction/)

    // Tampered archivedSorobanEntries in reviewed candidate fails inspection.
    expect(() => inspect(purchase, candidate.envelopeXdr, TESTNET, false, { ...candidate, archivedSorobanEntries: [0, 1] })).toThrow(/ChangedTransaction/)

    // Simulation missing expected archived deployment entries fails.
    server.simulateTransaction.mockResolvedValueOnce(f.sim)
    await expect(simulate(purchase, f.digest, TESTNET)).rejects.toThrow(/SimulationFailed/)

    // Active deployment whose simulation unexpectedly archives instance fails.
    server.verifiedDeployment.mockResolvedValueOnce({ head: f.head, instance: 'active', code: 'active', archivedEntries: [] })
    server.simulateTransaction.mockResolvedValueOnce(archivedSim)
    await expect(simulate(purchase, f.digest, TESTNET)).rejects.toThrow(/SimulationFailed/)

    // Insufficient funds once restoration fee is included.
    const rawBalance = xdr.LedgerEntryData.fromXDR(f.payer.value.data.toXDR('base64'), 'base64')
    if (rawBalance.type !== 'account') throw Error('Unexpected account')
    const itemTotal = purchase.items.reduce((sum, item) => sum + BigInt(item.price), 0n)
    const minReserve = BigInt(f.head.headerXdr.baseReserve) * BigInt(2 + rawBalance.value.numSubEntries)
    const lowBalance = xdr.LedgerEntryData.account(new xdr.AccountEntry({
      ...rawBalance.value,
      balance: minReserve + itemTotal + 100n + restorationFee - 1n,
    }))
    server.getLedgerEntries.mockImplementationOnce((payerKey: xdr.LedgerKey) => ({
      latestLedger: f.ledger, entries: [{ key: payerKey, val: lowBalance }],
    }))
    await expect(simulate(purchase, f.digest, TESTNET)).rejects.toThrow(/InsufficientFunds/)

    // Restoration fee exceeding 10_000_000 stroops ceiling is rejected.
    const overFee = 10_000_000n
    server.simulateTransaction.mockResolvedValueOnce({
      ...archivedSim,
      minResourceFee: overFee.toString(),
      transactionData: new SorobanDataBuilder(new xdr.SorobanTransactionData({ ...archivedData, resourceFee: overFee })),
    })
    await expect(simulate(purchase, f.digest, TESTNET)).rejects.toThrow(/SimulationFailed/)

    // Broadcast checks exact archived candidate metadata and signature.
    const tx = new Transaction(candidate.envelopeXdr, TESTNET.networkPassphrase)
    tx.sign(Keypair.random())
    await expect(broadcast(TESTNET, tx.toXDR(), purchase, candidate)).rejects.toThrow(/Unauthorized/)
  } finally {
    vi.useRealTimers()
  }
})

test('broadcast classifies distinct RPC send outcomes without retrying', async () => {
  vi.useFakeTimers()
  try {
    const f = fixture()
    const payerKey = Keypair.random()
    const payerPurchase = { ...purchase, payer: payerKey.publicKey() }
    const now = Number(purchase.items[0]!.validFrom)
    vi.setSystemTime(now * 1000)
    const unsigned = new Transaction(f.envelope, TESTNET.networkPassphrase)
    const rebuilt = inspect(
      { ...purchase },
      f.envelope.toXDR('base64'),
      TESTNET,
      true,
    )
    vi.setSystemTime(Number(rebuilt.minTime) * 1000)
    void payerPurchase
    void unsigned
    server.verifiedHead.mockResolvedValue(f.head)
    const candidate = {
      ...rebuilt,
      digest: f.digest,
      profile: TESTNET.epoch,
      fresh: [true, true, true],
    }
    const envXdr = f.envelope.toXDR('base64')
    const txHash = rebuilt.txHash

    // PENDING with matching hash succeeds once.
    server.sendTransaction.mockResolvedValueOnce({ status: 'PENDING', hash: txHash })
    await expect(broadcast(TESTNET, envXdr, purchase, candidate)).resolves.toEqual({ txHash, status: 'PENDING' })

    // Distinct non-PENDING outcomes report UnknownOutcome with exact rpcStatus.
    for (const status of ['DUPLICATE', 'TRY_AGAIN_LATER', 'ERROR'] as const) {
      server.sendTransaction.mockResolvedValueOnce({ status, hash: txHash })
      await expect(broadcast(TESTNET, envXdr, purchase, candidate)).rejects.toMatchObject({
        code: 'UnknownOutcome',
        details: { rpcStatus: status },
      })
    }

    // Wrong returned hash.
    const wrongHash = 'ff'.repeat(32)
    server.sendTransaction.mockResolvedValueOnce({ status: 'PENDING', hash: wrongHash })
    await expect(broadcast(TESTNET, envXdr, purchase, candidate)).rejects.toMatchObject({
      code: 'UnknownOutcome',
      details: { rpcStatus: 'WRONG_HASH', returnedHash: wrongHash },
    })

    // Transport error and invalid response.
    server.sendTransaction.mockRejectedValueOnce(new Error('network reset'))
    await expect(broadcast(TESTNET, envXdr, purchase, candidate)).rejects.toMatchObject({
      code: 'UnknownOutcome',
      details: { rpcStatus: 'TRANSPORT_ERROR' },
    })
    server.sendTransaction.mockResolvedValueOnce({ unexpected: true })
    await expect(broadcast(TESTNET, envXdr, purchase, candidate)).rejects.toMatchObject({
      code: 'UnknownOutcome',
      details: { rpcStatus: 'INVALID_RESPONSE' },
    })
  } finally {
    vi.useRealTimers()
  }
})

test('only native XLM can create a classic account and fees stay in XLM', () => {
  const fresh = purchase.items.map(() => true)
  const usdc = { ...purchase, asset: TESTNET_USDC.contractId }
  const funds = { assetAvailable: 100000000n }
  expect(() => preflight(purchase, fresh, 100000000n, 5000000n, 100n)).not.toThrow()
  expect(() => preflight(usdc, fresh, 100n, 5000000n, 100n, funds)).toThrow(/USDC/)
  expect(() => preflight(usdc, fresh.map(() => false), 100n, 5000000n, 100n, funds)).not.toThrow()
  expect(() => preflight({ ...usdc, items: purchase.items.map(i => ({ ...i, asset: purchase.nativeSac })) },
    fresh, 100n, 5000000n, 100n, funds)).toThrow(/Mixed/)
})

test('W routing is lossless and rejects different or noncanonical IDs', () => {
  for (const id of ['0', '18446744073709551615']) {
    const w = encodeTreasury(purchase.checkout, id)
    expect(decodeTreasury(w)).toEqual({ contract: purchase.checkout, id })
    expect(() => payoutTarget(w, '1')).toThrow(/MUXED_PAYEE_MISMATCH/)
  }
  for (const id of ['01', '-1', '18446744073709551616']) {
    expect(() => encodeTreasury(purchase.checkout, id)).toThrow()
  }
})
