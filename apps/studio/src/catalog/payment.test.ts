// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PayoutWallet } from '@stemproof/stellar'

const mocks = vi.hoisted(() => ({
  orders: {
    add: vi.fn(),
    update: vi.fn(),
    get: vi.fn(),
    delete: vi.fn(),
    where: vi.fn(),
  },
  transaction: vi.fn(),
  marker: vi.fn(),
  recoverHash: vi.fn(),
  simulate: vi.fn(),
  checkFunding: vi.fn(),
  inspect: vi.fn(),
  lockCheckout: vi.fn(async () => async () => {}),
  broadcast: vi.fn(),
  lookup: vi.fn(),
  paymentSummary: vi.fn(),
  rpcHead: vi.fn(),
  checkRecipe: vi.fn(),
  validateOrder: vi.fn(),
  renderMix: vi.fn(),
  editionDigest: vi.fn(),
  deliveryContext: vi.fn(),
  encodeArrangement: vi.fn(),
  randomId: vi.fn(),
  cut: vi.fn(),
  signApproval: vi.fn(),
  signWallet: vi.fn(),
  receiptRegister: vi.fn(),
  receiptStatus: vi.fn(),
  receiptBundle: vi.fn(),
  receiptReady: vi.fn(),
  verifyReceipt: vi.fn(),
  verifyOrderReceipt: vi.fn(),
  assertListed: vi.fn(),
  originals: vi.fn(),
  record: vi.fn(),
  recordOrder: vi.fn(),
  recoverOrderWithProof: vi.fn(),
  request: vi.fn(),
  trust: vi.fn(),
  write: vi.fn(),
  resolveCheckoutBrief: vi.fn(),
  blocked: vi.fn(),
  buildCheckoutItems: vi.fn(),
  selectionWarnings: vi.fn(),
}))

vi.mock('../orders/db', () => ({ db: { orders: mocks.orders, transaction: mocks.transaction } }))
vi.mock('@stemproof/stellar', () => ({
  assertActive: vi.fn(),
  StrKey: { decodeEd25519PublicKey: () => new Uint8Array([1, 2, 3]) },
  marker: mocks.marker,
  recoverHash: mocks.recoverHash,
  simulate: mocks.simulate,
  checkFunding: mocks.checkFunding,
  inspect: mocks.inspect,
  broadcast: mocks.broadcast,
  lookup: mocks.lookup,
  paymentSummary: mocks.paymentSummary,
  verifiedNetworkHead: () => mocks.rpcHead(),
  rpcServer: () => ({ getLatestLedger: mocks.rpcHead }),
}))
vi.mock('@stemproof/generated/stemproof.js', () => ({
  checkRecipe: mocks.checkRecipe,
  validateOrder: mocks.validateOrder,
  orderDigest: () => new Uint8Array([1]),
  renderMix: mocks.renderMix,
  editionDigest: mocks.editionDigest,
  DeliveryContext: mocks.deliveryContext,
}))
vi.mock('../timeline/recipe', () => ({ encodeArrangement: mocks.encodeArrangement }))
vi.mock('../orders/project', () => ({ randomId: mocks.randomId }))
vi.mock('../recut/cut', () => ({ cut: mocks.cut, SIX_SECONDS: 6 }))
vi.mock('../receipts/client', () => ({
  ReceiptClient: class {
    ready = mocks.receiptReady
    register = mocks.receiptRegister
    status = mocks.receiptStatus
    bundle = mocks.receiptBundle
  },
  ReceiptError: class ReceiptError extends Error {
    constructor(readonly status: number, readonly retryAfterSeconds: number | null = null) {
      super('receipt')
    }
  },
}))
vi.mock('../receipts/verify', () => ({
  verifyReceipt: mocks.verifyReceipt,
  trustSnapshot: vi.fn(),
  verifyOrderReceipt: mocks.verifyOrderReceipt,
}))
vi.mock('./checkoutIntent', () => ({ lockCheckout: mocks.lockCheckout }))
vi.mock('./api', () => ({
  OrderMaterializeError: class OrderMaterializeError extends Error {
    constructor(readonly kind: string, message: string) {
      super(message)
    }
  },
  assertListed: mocks.assertListed,
  enc: (value: unknown) => new TextEncoder().encode(JSON.stringify(value)),
  hex: (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''),
  originals: mocks.originals,
  record: mocks.record,
  recordOrder: mocks.recordOrder,
  recoverOrderWithProof: mocks.recoverOrderWithProof,
  request: mocks.request,
  TESTNET: { networkId: 'net', checkout: 'checkout', nativeSac: 'sac', epoch: 'profile', networkPassphrase: 'Test SDF Network ; September 2015' },
  trust: mocks.trust,
}))
vi.mock('../export/validate', () => ({ write: mocks.write }))
vi.mock('../export/eligibility', () => ({}))
vi.mock('./brief', () => ({ resolveCheckoutBrief: mocks.resolveCheckoutBrief }))
vi.mock('./rules', () => ({
  blocked: mocks.blocked,
  buildCheckoutItems: mocks.buildCheckoutItems,
  selectionWarnings: mocks.selectionWarnings,
  isSelfOwned: () => false,
  effectivePriceStroops: () => '1',
  pricingSummary: () => ({}),
}))

import { checkout, exportEdition, recover, sign } from './payment'

const wallet = { account: 'GPAYER', signApproval: mocks.signApproval, sign: mocks.signWallet } as unknown as PayoutWallet & { signApproval: ReturnType<typeof vi.fn>; sign: ReturnType<typeof vi.fn> }
const brief = {
  schema: 'stemproof/brief/1',
  useCode: 1,
  campaignId: 'camp1',
  recipientId: 'recp1',
  label: 'Client / Campaign',
  useAt: '1800000000',
}

function stem(overrides: Record<string, unknown> = {}) {
  return {
    id: 'stem-1',
    title: 'Warm Drums',
    agreement: 'Terms',
    grant: {
      validFrom: '1700000000',
      validUntil: '1900000000',
      allowedFlags: 127,
      source: 'hash1',
    },
    ...overrides,
  } as never
}

const policies = () => ({
  policy: new TextEncoder().encode(JSON.stringify({ lastLedger: 100 })),
  validators: new Uint8Array([9]),
})

const journal = (overrides: Record<string, unknown> = {}) => ({
  account: 'GPAYER',
  txHash: 'txhash',
  digest: '01',
  expires: 1900000000,
  brief,
  mix: { tracks: [], clips: [] },
  stems: [stem()],
  order: {
    profile: 'profile',
    purchase: {
      networkId: 'net', checkout: 'checkout', nativeSac: 'sac',
      payer: 'GPAYER',
      orderId: 'order-1',
      items: [
        { source: 'hash1', payee: 'payee1', price: '10000000' },
        { source: 'hash2', payee: 'payee2', price: '10000000' },
        { source: 'hash3', payee: 'payee3', price: '10000000' },
      ],
    },
    privateTerms: [
      { editor: 'editor', flags: 127 },
      { editor: 'editor2', flags: 63 },
      { editor: 'editor3', flags: 63 },
    ],
  },
  setup: policies(),
  created: 1700000000000,
  masters: [
    { digest: 'hash1', pcm: new Uint8Array([1]), frames: 48 },
    { digest: 'hash2', pcm: new Uint8Array([2]), frames: 48 },
    { digest: 'hash3', pcm: new Uint8Array([3]), frames: 48 },
  ],
  ...overrides,
}) as never

beforeEach(() => {
  vi.resetAllMocks()
  ;(wallet as unknown as { signApproval: ReturnType<typeof vi.fn>; sign: ReturnType<typeof vi.fn> }).signApproval.mockImplementation(async () => 'sig')
  ;(wallet as unknown as { signApproval: ReturnType<typeof vi.fn>; sign: ReturnType<typeof vi.fn> }).sign.mockImplementation(async () => 'signed')
  mocks.orders.add.mockResolvedValue(undefined)
  mocks.orders.update.mockResolvedValue(undefined)
  mocks.orders.get.mockResolvedValue(null)
  mocks.orders.delete.mockResolvedValue(undefined)
  mocks.orders.where.mockReturnValue({
    equals: () => ({
      filter: (fn: (row: Record<string, unknown>) => boolean) => ({
        count: async () => {
          fn({ attempt: undefined, expired: undefined })
          fn({ attempt: { stage: 'confirmed' }, expired: false })
          return 0
        },
      }),
    }),
  })
  mocks.transaction.mockImplementation(async (_mode: unknown, _table: unknown, fn: () => Promise<unknown>) => fn())
  mocks.marker.mockResolvedValue({ state: 'absent', closeTime: 0 })
  mocks.recoverHash.mockResolvedValue({ stage: 'confirmed', ledger: 10, txHash: 'txhash' })
  const future = String(Math.floor(Date.now() / 1000) + 900)
  mocks.simulate.mockResolvedValue({ profile: 'profile', txHash: 'txhash', sequence: '1', minTime: '1', maxTime: future, feeStroops: '100', envelopeXdr: 'xdr' })
  mocks.checkFunding.mockResolvedValue({ ledger: 5, balance: '100' })
  mocks.inspect.mockReturnValue({ txHash: 'txhash', sequence: '1', minTime: '1', maxTime: future, feeStroops: '100' })
  mocks.broadcast.mockResolvedValue(undefined)
  mocks.lookup.mockResolvedValue({ stage: 'confirmed', ledger: 10, txHash: 'txhash' })
  mocks.rpcHead.mockResolvedValue({ sequence: 10 })
  mocks.validateOrder.mockReturnValue('01')
  mocks.renderMix.mockReturnValue({ info: JSON.stringify({ hash: 'master-hash' }), free: vi.fn() })
  mocks.editionDigest.mockReturnValue(new Uint8Array([4, 5]))
  mocks.encodeArrangement.mockReturnValue(new Uint8Array([1, 0, 0, 0, 0, 0, 0, 0]))
  mocks.randomId.mockReturnValue('rand-1')
  mocks.cut.mockReturnValue({ tracks: [], clips: [] })
  mocks.receiptReady.mockResolvedValue(true)
  mocks.receiptRegister.mockResolvedValue({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null })
  mocks.receiptStatus.mockResolvedValue({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 10, reason: null, retryAfterSeconds: null })
  mocks.receiptBundle.mockResolvedValue(new Uint8Array([6]))
  mocks.verifyReceipt.mockReturnValue({ ledger: 10, txHash: 'txhash', closeTime: '1800000000' })
  mocks.verifyOrderReceipt.mockReturnValue({ ledger: 10, txHash: 'txhash', closeTime: '1800000000' })
  mocks.assertListed.mockResolvedValue(undefined)
  mocks.originals.mockResolvedValue([
    { digest: 'hash1', pcm: new Uint8Array([1]), frames: 48 },
    { digest: 'hash2', pcm: new Uint8Array([2]), frames: 48 },
    { digest: 'hash3', pcm: new Uint8Array([3]), frames: 48 },
  ])
  mocks.record.mockResolvedValue(undefined)
  mocks.recordOrder.mockResolvedValue({ txHash: 'txhash', ledger: 10 })
  mocks.recoverOrderWithProof.mockResolvedValue({ txHash: 'txhash', ledger: 10 })
  mocks.request.mockResolvedValue([])
  mocks.trust.mockResolvedValue(policies())
  mocks.write.mockReturnValue(new Uint8Array([7]))
  mocks.resolveCheckoutBrief.mockReturnValue(brief)
  mocks.blocked.mockReturnValue([])
  mocks.selectionWarnings.mockReturnValue([])
  mocks.buildCheckoutItems.mockReturnValue([{ slot: 0, price: '10000000' }])
})
afterEach(() => vi.unstubAllGlobals())

describe('catalog payment checkout and recovery', () => {
  it('checks out, journals and broadcasts orders', async () => {
    const result = await checkout(
      wallet,
      [stem()],
      [{ frames: 48000 } as never],
      { tracks: [], clips: [] } as never,
      'Client',
      'Campaign',
      '1700000000',
      '1900000000',
      true,
    )
    expect(mocks.lockCheckout).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ txHash: 'txhash', digest: '01', account: 'GPAYER' })
    expect(mocks.orders.add).toHaveBeenCalledWith(expect.objectContaining({ txHash: 'txhash' }))
    expect(mocks.assertListed).toHaveBeenCalledTimes(2)
    expect(mocks.buildCheckoutItems).toHaveBeenCalledWith(
      expect.any(Array),
      [127],
      [expect.objectContaining({ initialRecipe: null, campaignId: 'camp1' })],
      'GPAYER',
    )
    expect(mocks.checkRecipe).toHaveBeenCalled()

    // Rule warnings block checkout.
    mocks.blocked.mockReturnValueOnce(['blocked right'])
    await expect(
      checkout(wallet, [stem()], [], { tracks: [], clips: [] } as never, 'Client', 'Campaign', '1700000000', '1900000000', false),
    ).rejects.toThrow('blocked right')
    mocks.selectionWarnings.mockReturnValueOnce(['duplicate payee'])
    await expect(
      checkout(wallet, [stem()], [], { tracks: [], clips: [] } as never, 'Client', 'Campaign', '1700000000', '1900000000', false),
    ).rejects.toThrow('duplicate payee')

    // Brief outside license window.
    mocks.resolveCheckoutBrief.mockReturnValueOnce({ ...brief, useAt: '100' })
    await expect(
      checkout(wallet, [stem()], [], { tracks: [], clips: [] } as never, 'Client', 'Campaign', '1700000000', '1900000000', false),
    ).rejects.toThrow("The client brief's intended use date must fall inside every recording's license window.")

    // Policy near expiry.
    mocks.checkFunding.mockResolvedValueOnce({ ledger: 99, balance: '100' })
    await expect(
      checkout(wallet, [stem()], [], { tracks: [], clips: [] } as never, 'Client', 'Campaign', '1700000000', '1900000000', false),
    ).rejects.toThrow('The review policy is close to expiry.')

    // Pending order conflict.
    mocks.orders.where.mockReturnValueOnce({
      equals: () => ({
        filter: () => ({ count: async () => 1 }),
      }),
    })
    await expect(
      checkout(wallet, [stem()], [], { tracks: [], clips: [] } as never, 'Client', 'Campaign', '1700000000', '1900000000', false),
    ).rejects.toThrow('Resume the pending transaction before paying again.')

    // Broadcast errors are ignored after journaling.
    mocks.broadcast.mockRejectedValueOnce(new Error('timeout'))
    await expect(
      checkout(wallet, [stem()], [], { tracks: [], clips: [] } as never, 'Client', 'Campaign', '1700000000', '1900000000', false),
    ).resolves.toMatchObject({ txHash: 'txhash' })
  })

  it('recovers confirmed orders, expired orders and archive evidence', async () => {
    const status = vi.fn()
    const show = vi.fn()
    const signal = new AbortController().signal

    // Already expired.
    await recover(journal({ expired: true }), wallet, signal, show, status)
    expect(status).toHaveBeenCalledWith('The transaction expired without settling.')

    // Failed stage still reports then throws.
    mocks.lookup.mockResolvedValueOnce({ txHash: 'txhash', stage: 'failed', ledger: 10 })
    await expect(recover(journal(), wallet, signal, show, status)).rejects.toThrow(
      'Transaction failed. No musician payouts settled.',
    )
    expect(mocks.record).not.toHaveBeenCalled()

    // Confirmed with local proof.
    await recover(journal({ proof: new Uint8Array([1]) }), wallet, signal, show, status)
    expect(mocks.verifyReceipt).toHaveBeenCalled()
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ proof: expect.any(Uint8Array) }))
    expect(status).toHaveBeenLastCalledWith('Offline evidence verified')

    // Confirmed without proof: archive bundle fetched.
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 10, reason: null, retryAfterSeconds: null })
    await recover(journal(), wallet, signal, show, status)
    expect(mocks.receiptBundle).toHaveBeenCalledWith('profile', 'txhash', signal)
    expect(mocks.orders.update).toHaveBeenCalledWith('txhash', expect.objectContaining({ proof: expect.any(Uint8Array) }))

    // Archive pending review.
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'blocked', ledger: null, reason: 'failed', retryAfterSeconds: null })
    await expect(recover(journal(), wallet, signal, show, status)).rejects.toThrow('Archive pending review.')

    // Unexpected bundle type.
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 10, reason: null, retryAfterSeconds: null })
    mocks.receiptBundle.mockResolvedValueOnce('not-bytes')
    await expect(recover(journal(), wallet, signal, show, status)).rejects.toThrow('Expected an archive proof.')

    // Absent marker after expiry marks expired.
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null })
    mocks.marker.mockResolvedValueOnce({ state: 'absent', closeTime: 9999999999 })
    await recover(journal({ expires: 1 }), wallet, signal, show, status)
    expect(show).toHaveBeenCalledWith(expect.objectContaining({ expired: true }))

    // Conflicting marker throws.
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null })
    mocks.marker.mockResolvedValueOnce({ state: 'conflict' })
    await expect(recover(journal({ expires: 1 }), wallet, signal, show, status)).rejects.toThrow(
      'This order ID belongs to another purchase.',
    )

    // Matching marker recovers by hash.
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.receiptStatus
      .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null })
      .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 20, reason: null, retryAfterSeconds: null })
    mocks.marker.mockResolvedValueOnce({ state: 'matching', ledger: 20 })
    mocks.recoverHash.mockResolvedValueOnce({ stage: 'confirmed', ledger: 20, txHash: 'txhash' })
    await recover(journal({ expires: 1 }), wallet, signal, show, status)
    expect(mocks.recoverHash).toHaveBeenCalledWith(expect.anything(), '01', 20)

    // Aborted wait exits promptly.
    const controller = new AbortController()
    mocks.lookup.mockImplementationOnce(async () => {
      controller.abort(new Error('cancelled'))
      return null
    })
    await expect(
      recover(journal({ expires: 9999999999 }), wallet, controller.signal, show, status),
    ).rejects.toThrow('cancelled')
  })

  it('exports and signs editions', async () => {
    await expect(exportEdition(journal(), wallet, false, 'private')).rejects.toThrow('Reconnect the paying wallet.')
    await expect(exportEdition(journal({ proof: new Uint8Array([1]) }), { ...wallet, account: 'other' } as never, false, 'private')).rejects.toThrow(
      'Reconnect the paying wallet.',
    )
    await expect(exportEdition(journal({ proof: new Uint8Array([1]), masters: [] }), wallet, false, 'private')).rejects.toThrow(
      'Verify all lossless recordings before signing.',
    )

    const exported = await exportEdition(journal({ proof: new Uint8Array([1]) }), wallet, false, 'private')
    expect(exported).toMatchObject({ digest: 'master-hash', reference: '0405' })
    expect(mocks.orders.update).toHaveBeenCalledWith('txhash', { editionDigest: '0405', masterDigest: 'master-hash' })

    mocks.orders.update.mockClear()
    const recut = await exportEdition(journal({ proof: new Uint8Array([1]) }), wallet, true, 'private')
    expect(recut.bytes).toBeInstanceOf(Uint8Array)
    expect(mocks.cut).toHaveBeenCalledWith(expect.anything(), 0, 6)
    expect(mocks.encodeArrangement).toHaveBeenCalledWith(expect.anything(), 1)
    expect(mocks.orders.update).not.toHaveBeenCalled()

    const signed = await sign(journal({ proof: new Uint8Array([1]) }), wallet, false)
    expect(signed).toBeInstanceOf(Uint8Array)
  })

  it('waits through archive polling with timers and aborts an active wait', async () => {
    vi.useFakeTimers()
    try {
      const show = vi.fn()
      const status = vi.fn()

      // Abort while waiting for the next lookup.
      const aborted = new AbortController()
      mocks.lookup.mockResolvedValueOnce(null)
      const cancelled = recover(journal({ expires: 9999999999 }), wallet, aborted.signal, show, status)
      await Promise.resolve()
      await Promise.resolve()
      aborted.abort(new Error('cancelled in wait'))
      await expect(cancelled).rejects.toThrow('cancelled in wait')

      // Timer fires, lookup confirms, archive is pending with RPC down then available.
      mocks.lookup.mockResolvedValueOnce(null).mockResolvedValueOnce({ stage: 'confirmed', ledger: 10, txHash: 'txhash' })
      mocks.receiptStatus
        .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: 10, reason: null, retryAfterSeconds: 1 })
        .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 10, reason: null, retryAfterSeconds: null })
      mocks.rpcHead.mockRejectedValueOnce(new Error('rpc down'))
      const pending = recover(
        journal({ expires: 9999999999 }),
        wallet,
        new AbortController().signal,
        show,
        status,
      )
      await vi.advanceTimersByTimeAsync(5000)
      await vi.advanceTimersByTimeAsync(5000)
      await pending
      expect(status).toHaveBeenCalledWith(expect.stringContaining('has not indexed ledger 10'))
      expect(mocks.receiptBundle).toHaveBeenCalled()

      // RPC head resolves and remaining ledgers are reported.
      mocks.lookup.mockResolvedValueOnce(null).mockResolvedValueOnce({ stage: 'confirmed', ledger: 10, txHash: 'txhash' })
      mocks.receiptStatus
        .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'waiting_archive', ledger: 10, reason: null, retryAfterSeconds: 1 })
        .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 10, reason: null, retryAfterSeconds: null })
      mocks.rpcHead.mockResolvedValueOnce({ sequence: 0 })
      const waiting = recover(
        journal({ expires: 9999999999 }),
        wallet,
        new AbortController().signal,
        show,
        status,
      )
      await vi.advanceTimersByTimeAsync(5000)
      await vi.advanceTimersByTimeAsync(5000)
      await waiting
      expect(status).toHaveBeenCalledWith(expect.stringContaining('remaining until archive checkpoint'))
    } finally {
      vi.useRealTimers()
    }
  })

  it('covers unsigned crash recovery, catalog conflicts, materialize fallbacks, and receipt errors', async () => {
    const show = vi.fn()
    const status = vi.fn()
    const signal = new AbortController().signal

    // Provably unsigned crash recovery -> absent deletes journal and stops
    mocks.receiptStatus.mockRejectedValueOnce(new (await import('../receipts/client')).ReceiptError(404, null))
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.request.mockResolvedValueOnce([])
    await recover(journal({ submissionStage: 'reserved' }), wallet, signal, show, status)
    expect(mocks.orders.delete).toHaveBeenCalledWith('txhash')
    expect(status).toHaveBeenCalledWith('Checkout stopped before wallet signing. No payment was sent.')

    // Crash recovery where RPC already has the tx -> advances submissionStage to send_started
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 10, reason: null, retryAfterSeconds: null })
    mocks.lookup.mockResolvedValueOnce({ stage: 'confirmed', ledger: 10, txHash: 'txhash' })
    mocks.request.mockResolvedValueOnce([])
    await recover(journal({ submissionStage: 'registered' }), wallet, signal, show, status)
    expect(mocks.orders.update).toHaveBeenCalledWith('txhash', { submissionStage: 'send_started' })

    // Catalog conflict throws OrderMaterializeError
    mocks.request.mockResolvedValueOnce([{ tx_hash: 'txhash', order_id: 'other-order', order_digest: '01', ledger: 10 }])
    await expect(recover(journal({ proof: new Uint8Array([1]) }), wallet, signal, show, status)).rejects.toThrow(/Order conflict/)

    // Catalog present marks catalogRecorded and skips recordOrder
    mocks.recordOrder.mockClear()
    mocks.request.mockResolvedValueOnce([{ tx_hash: 'txhash', order_id: 'order-1', order_digest: '01', ledger: 10 }])
    await recover(journal({ proof: new Uint8Array([1]) }), wallet, signal, show, status)
    expect(mocks.recordOrder).not.toHaveBeenCalled()

    // tryMaterialize: unconfirmed + proof falls back to recoverOrderWithProof
    const { OrderMaterializeError } = await import('./api')
    mocks.request.mockResolvedValueOnce([])
    mocks.recordOrder.mockRejectedValueOnce(new OrderMaterializeError('unconfirmed', 'wait'))
    await recover(journal({ proof: new Uint8Array([1]) }), wallet, signal, show, status)
    expect(mocks.recoverOrderWithProof).toHaveBeenCalled()

    // tryMaterialize: conflict throws
    mocks.request.mockResolvedValueOnce([])
    mocks.recordOrder.mockRejectedValueOnce(new OrderMaterializeError('conflict', 'dup'))
    await expect(recover(journal({ proof: new Uint8Array([1]) }), wallet, signal, show, status)).rejects.toThrow('dup')

    // Pre-existing failed attempt throws
    await expect(
      recover(journal({ attempt: { stage: 'failed', txHash: 'txhash', ledger: 10 } }), wallet, signal, show, status),
    ).rejects.toThrow(/Transaction failed/)

    // Wallet / order mismatch throws
    await expect(
      recover(journal(), { ...wallet, account: 'GOTHER' } as never, signal, show, status),
    ).rejects.toThrow(/Check the paying wallet/)

    // Matching marker with mismatched txHash throws
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null })
    mocks.marker.mockResolvedValueOnce({ state: 'matching', ledger: 20 })
    mocks.recoverHash.mockResolvedValueOnce({ stage: 'confirmed', ledger: 20, txHash: 'different-tx' })
    await expect(recover(journal({ expires: 1 }), wallet, signal, show, status)).rejects.toThrow(/Payment mismatch/)

    // Matching marker with collectorBlocked and null recoverHash throws
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'blocked', ledger: 20, reason: 'err', retryAfterSeconds: null })
    mocks.marker.mockResolvedValueOnce({ state: 'matching', ledger: 20 })
    mocks.recoverHash.mockResolvedValueOnce(null)
    await expect(recover(journal({ expires: 1 }), wallet, signal, show, status)).rejects.toThrow(/receipt evidence is unavailable/)

    // Transient failures > 5 throws unavailable
    vi.useFakeTimers()
    try {
      mocks.lookup.mockResolvedValue(null)
      mocks.receiptStatus.mockRejectedValue(new Error('down'))
      const p = recover(journal({ expires: 9999999999 }), wallet, signal, show, status)
      const expectation = expect(p).rejects.toThrow(/Receipt service unavailable/)
      for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(5000)
      await expectation
    } finally {
      vi.useRealTimers()
    }
  })
})
