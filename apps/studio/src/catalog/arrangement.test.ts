// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  backupMix: vi.fn(),
  restoreMix: vi.fn(),
  db: {
    orders: {
      add: vi.fn(),
      update: vi.fn(),
      get: vi.fn(),
      delete: vi.fn(),
    },
    transaction: vi.fn(),
  },
  history: vi.fn(),
  privateLicense: vi.fn(),
  checkFunding: vi.fn(),
  inspect: vi.fn(),
  lookup: vi.fn(),
  marker: vi.fn(),
  simulate: vi.fn(),
  lockCheckout: vi.fn(async () => async () => {}),
  broadcast: vi.fn(),
  authorize: vi.fn(),
  download: vi.fn(),
  request: vi.fn(),
  trust: vi.fn(),
  getLimits: vi.fn(),
  importRecording: vi.fn(),
  pack: vi.fn(),
  resolveCheckoutBrief: vi.fn(),
  randomId: vi.fn(),
  receiptStatus: vi.fn(),
  receiptRegister: vi.fn(),
  receiptBundle: vi.fn(),
  receiptReady: vi.fn(),
  verifyOrderReceipt: vi.fn(),
  recordOrder: vi.fn(),
  recoverOrderWithProof: vi.fn(),
  arrangementInputsResult: '{"flags":[3,3],"commitment":"commit"}',
  verifyArrangement: vi.fn(),
  verifyLicenseGrant: vi.fn(),
  inspectRecording: vi.fn(),
  walletSign: vi.fn(async () => 'signed'),
  renderArrangement: vi.fn(),
  arrangementEditionDigest: vi.fn(),
  arrangementSidecar: vi.fn(),
  licenseOrderDigest: vi.fn(),
  licenseTermsDigest: vi.fn(),
  agreementDigest: vi.fn(),
  licenseGrantDigest: vi.fn(),
  decodeMix: vi.fn(),
  editionBlockers: vi.fn(),
  fetch: vi.fn(),
}))

vi.mock('./mixRecovery', () => ({
  backupMix: mocks.backupMix,
  restoreMix: mocks.restoreMix,
  db: mocks.db,
  history: mocks.history,
}))
vi.mock('@stemproof/stellar', () => ({
  assertActive: vi.fn(),
  StrKey: { decodeEd25519PublicKey: () => new Uint8Array([1, 2, 3]) },
  TESTNET_USDC: { contractId: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA', symbol: 'USDC', decimals: 7 },
  assetGrantDigest: vi.fn(() => '00'.repeat(32)),
  assetOrderDigest: vi.fn(() => '00'.repeat(32)),
  payoutTarget: vi.fn((payee: string, mux?: string) => ({ destination: payee, muxId: mux })),
  verifyAssetGrant: vi.fn(() => false),
  checkFunding: mocks.checkFunding,
  inspect: mocks.inspect,
  lookup: mocks.lookup,
  marker: mocks.marker,
  recoverHash: vi.fn(async () => null),
  simulate: mocks.simulate,
  broadcast: mocks.broadcast,
  privateLicense: mocks.privateLicense,
}))
vi.mock('@stemproof/generated/stemproof.js', () => ({
  arrangementInputs: () => mocks.arrangementInputsResult,
  licenseGrantDigest: (...args: unknown[]) => mocks.licenseGrantDigest(...args),
  licenseTermsDigest: (...args: unknown[]) => mocks.licenseTermsDigest(...args),
  licenseOrderDigest: (...args: unknown[]) => mocks.licenseOrderDigest(...args),
  renderArrangement: (...args: unknown[]) => mocks.renderArrangement(...args),
  importRecording: (...args: unknown[]) => mocks.inspectRecording(...args),
  agreementDigest: (...args: unknown[]) => mocks.agreementDigest(...args),
  verifyLicenseGrant: (...args: unknown[]) => mocks.verifyLicenseGrant(...args),
  arrangementEditionDigest: (...args: unknown[]) => mocks.arrangementEditionDigest(...args),
  arrangementSidecar: (...args: unknown[]) => mocks.arrangementSidecar(...args),
  verifyArrangement: (...args: unknown[]) => mocks.verifyArrangement(...args),
}))
vi.mock('./checkoutIntent', () => ({ lockCheckout: mocks.lockCheckout }))
vi.mock('./api', () => ({
  OrderMaterializeError: class OrderMaterializeError extends Error {
    constructor(readonly kind: string, message: string) {
      super(message)
    }
  },
  authorize: mocks.authorize,
  download: mocks.download,
  enc: (value: unknown) => new TextEncoder().encode(JSON.stringify(value)),
  hex: (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''),
  recordOrder: mocks.recordOrder,
  recoverOrderWithProof: mocks.recoverOrderWithProof,
  request: mocks.request,
  trust: mocks.trust,
  uploadApiOrigin: () => '',
}))
vi.mock('../audio/arrange', () => ({
  getLimits: mocks.getLimits,
  importRecording: mocks.importRecording,
  pack: mocks.pack,
}))
vi.mock('./brief', () => ({ resolveCheckoutBrief: mocks.resolveCheckoutBrief }))
vi.mock('../orders/project', () => ({ randomId: mocks.randomId }))
vi.mock('../keys/keyfile', () => ({ unhex: () => new Uint8Array([1, 2]) }))
vi.mock('../receipts/verify', () => ({
  trustSnapshot: vi.fn(),
  verifyOrderReceipt: mocks.verifyOrderReceipt,
}))
vi.mock('../receipts/client', () => ({
  ReceiptClient: class {
    ready = mocks.receiptReady
    status = mocks.receiptStatus
    register = mocks.receiptRegister
    bundle = mocks.receiptBundle
  },
  ReceiptError: class ReceiptError extends Error {
    status: number
    retryAfterSeconds: number | null
    constructor(status: number, retryAfterSeconds: number | null = null) {
      super('receipt')
      this.status = status
      this.retryAfterSeconds = retryAfterSeconds
    }
  },
}))
vi.mock('./editions', () => ({
  decodeMix: mocks.decodeMix,
  editionBlockers: mocks.editionBlockers,
  editRights: [
    [1, 'Distribution'],
    [2, 'Source handoff'],
    [4, 'Trim'],
    [8, 'Offset'],
    [16, 'Gain'],
    [32, 'Mute'],
    [64, 'Recut'],
    [128, 'Manual review'],
  ],
  requiredEdits: () => 3,
}))
vi.mock('../export/validate', () => ({ write: vi.fn(() => new Uint8Array([1])) }))
vi.mock('../export/eligibility', () => ({}))
vi.mock('../../../../packages/stellar/src/permission', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../../packages/stellar/src/permission')>()
  return { ...actual, privateLicense: (...args: unknown[]) => mocks.privateLicense(...args) }
})
vi.mock('../../../../packages/stellar/src/deployment', () => ({
  arrangementApi: () => '/api/v3/',
  arrangementProfile: () => ({ networkId: 'net', checkout: 'checkout', nativeSac: 'sac', epoch: 'profile' }),
  CATALOG: { minLicenses: 1, maxLicenses: 16, networkId: 'net', checkout: 'checkout', nativeSac: 'sac', epoch: 'profile' },
  ARRANGEMENT: { minLicenses: 1, maxLicenses: 16, networkId: 'net', checkout: 'checkout', nativeSac: 'sac', epoch: 'profile' },
  ARRANGEMENT_ASSETS: { minLicenses: 1, maxLicenses: 16, networkId: 'net', checkout: 'assets-checkout', nativeSac: 'sac', epoch: 'assets-profile', multiAsset: true },
  HISTORICAL_ARRANGEMENT: { epoch: 'old', checkout: 'old-checkout' },
}))

import { ReceiptError } from '../receipts/client'
import {
  applyPermission,
  collect,
  invalidateListings,
  licenseWindow,
  listings,
  packName,
  preview,
  purchaseMix,
  renewMix,
  resetEdit,
  validateListing,
  publishRecording,
  type Listing,
} from './arrangement'
import type { PayoutWallet } from '@stemproof/stellar'

const wallet = { account: 'GPAYER', signApproval: vi.fn(async () => 'sig'), sign: mocks.walletSign } as unknown as PayoutWallet & { signApproval: ReturnType<typeof vi.fn>; sign: ReturnType<typeof vi.fn> }

function listing(overrides: Record<string, unknown> = {}) {
  return {
    id: '11111111-1111-1111-1111-111111111111',
    title: 'Warm Drums',
    artistName: 'Mira',
    tags: ['Pack: First'],
    seeded: true,
    channels: 2,
    frames: 96000,
    agreement: 'Terms',
    grantSignature: 'grant-sig',
    grant: {
      networkId: 'net',
      checkout: 'checkout',
      nativeSac: 'sac',
      asset: 'sac',
      source: 'hash1',
      musician: 'musician1',
      payee: 'payee1',
      minPrice: '20000000',
      validFrom: '1700000000',
      validUntil: '2100000000',
      allowedFlags: 127,
      agreementDigest: '00',
    },
    ...overrides,
  } as unknown as Listing
}

const brief = {
  schema: 'stemproof/brief/1',
  useCode: 1,
  campaignId: 'camp1',
  recipientId: 'recp1',
  label: 'Client / Campaign',
  useAt: '1800000000',
}

const savedOrder = (overrides: Record<string, unknown> = {}) => ({
  account: 'GPAYER',
  txHash: 'txhash',
  digest: '01',
  state: 'settled',
  expires: 1900000000,
  brief,
  ids: ['stem-1', 'stem-2'],
  recipe: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
  setup: {
    policy: new TextEncoder().encode(JSON.stringify({ lastLedger: 1000 })),
    validators: new Uint8Array([9]),
  },
  order: {
    profile: 'profile',
    purchase: {
      networkId: 'net', checkout: 'checkout', nativeSac: 'sac',
      payer: 'GPAYER',
      orderId: 'order-1',
      items: [
        { source: 'hash1', payee: 'payee1', price: '10000000', sourceSlot: 0 },
        { source: 'hash2', payee: 'payee2', price: '5000000', sourceSlot: 1 },
      ],
    },
    privateTerms: [{ editor: 'ed', flags: 127 }, { editor: 'ed2', flags: 63 }],
  },
  proof: new Uint8Array([7]),
  ...overrides,
})

beforeEach(() => {
  vi.resetAllMocks()
  ;(wallet as unknown as { signApproval: ReturnType<typeof vi.fn>; sign: ReturnType<typeof vi.fn> }).signApproval.mockImplementation(async () => 'sig')
  ;(wallet as unknown as { sign: ReturnType<typeof vi.fn> }).sign.mockImplementation(async () => 'signed')
  mocks.arrangementInputsResult = '{"flags":[3,3],"commitment":"commit"}'
  mocks.db.orders.add.mockResolvedValue(undefined)
  mocks.db.orders.update.mockResolvedValue(undefined)
  mocks.db.orders.get.mockResolvedValue(null)
  mocks.db.orders.delete.mockResolvedValue(undefined)
  mocks.db.transaction.mockImplementation(async (_mode: unknown, _table: unknown, fn: () => Promise<unknown>) => fn())
  mocks.history.mockResolvedValue([])
  mocks.backupMix.mockResolvedValue(new Uint8Array([1, 2, 3]))
  mocks.privateLicense.mockReturnValue({
    grant: { source: 'hash1', payee: 'GPAYER', minPrice: '1', allowedFlags: 127 },
    terms: { agreement: 'Permission agreement' },
  })
  mocks.checkFunding.mockResolvedValue({ ledger: 5, balance: '100' })
  const future = String(Math.floor(Date.now() / 1000) + 900)
  mocks.inspect.mockReturnValue({ txHash: 'txhash', sequence: '1', minTime: '1', maxTime: future, feeStroops: '100' })
  mocks.simulate.mockResolvedValue({ profile: 'profile', txHash: 'txhash', sequence: '1', minTime: '1', maxTime: future, feeStroops: '100', envelopeXdr: 'xdr' })
  mocks.broadcast.mockResolvedValue(undefined)
  mocks.lookup.mockResolvedValue({ txHash: 'txhash', sequence: '1', stage: 'confirmed', ledger: 42 })
  mocks.marker.mockResolvedValue({ state: 'absent', closeTime: 0 })
  mocks.authorize.mockResolvedValue({ ts: '1', signature: 'auth' })
  mocks.trust.mockResolvedValue({
    policy: new TextEncoder().encode(JSON.stringify({ lastLedger: 100 })),
    validators: new Uint8Array([1]),
  })
  mocks.recordOrder.mockResolvedValue({ txHash: 'txhash', ledger: 42 })
  mocks.recoverOrderWithProof.mockResolvedValue({ txHash: 'txhash', ledger: 42 })
  mocks.verifyOrderReceipt.mockReturnValue({ ledger: 42, txHash: 'txhash', closeTime: '1800000000' })
  mocks.receiptReady.mockResolvedValue(true)
  mocks.receiptStatus.mockResolvedValue({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null })
  mocks.receiptRegister.mockResolvedValue({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null })
  mocks.getLimits.mockReturnValue({ unity: 65536 })
  mocks.importRecording.mockImplementation(async (file: File) => {
    const map: Record<string, string> = { 'stem-1': 'hash1', 'stem-2': 'hash2', 'hash1': 'hash1', 'hash2': 'hash2' }
    return {
      id: map[file.name] ?? 'hash1',
      name: file.name,
      frames: 96000,
      channels: 2,
      pcm: new Uint8Array(32),
    }
  })
  mocks.pack.mockReturnValue({ recipe: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]), packed: 'packed' })
  mocks.resolveCheckoutBrief.mockReturnValue(brief)
  mocks.randomId.mockReturnValue('rand-1')
  mocks.receiptBundle.mockResolvedValue(new Uint8Array([8, 8]))
  mocks.arrangementInputsResult = '{"flags":[3,3],"commitment":"commit"}'
  mocks.verifyArrangement.mockReturnValue(42)
  mocks.verifyLicenseGrant.mockReturnValue(true)
  mocks.inspectRecording.mockReturnValue('{"digest":"master-digest"}')
  mocks.renderArrangement.mockReturnValue('wav-bytes')
  mocks.arrangementEditionDigest.mockReturnValue(new Uint8Array([2]))
  mocks.arrangementSidecar.mockReturnValue('backup')
  mocks.licenseOrderDigest.mockReturnValue(new Uint8Array([1]))
  mocks.licenseTermsDigest.mockReturnValue(new Uint8Array([3]))
  mocks.agreementDigest.mockReturnValue(new Uint8Array([0]))
  mocks.licenseGrantDigest.mockReturnValue(new Uint8Array([4]))
  mocks.decodeMix.mockReturnValue({ tracks: [{ id: 't1' }], clips: [{ source: 0, track: 0 }] })
  mocks.editionBlockers.mockReturnValue([])
  vi.stubGlobal('fetch', mocks.fetch)
  vi.stubGlobal('crypto', { randomUUID: () => 'uuid-1' })
})
afterEach(() => vi.unstubAllGlobals())

describe('catalog arrangement helpers', () => {
  it('reads pack names and license windows', () => {
    expect(packName(listing())).toBe('First')
    expect(packName(listing({ tags: [] }))).toBeUndefined()
    expect(packName(listing({ seeded: false, tags: ['Pack: Hidden'] }))).toBeUndefined()
    const window = licenseWindow([listing(), listing({ grant: { ...listing().grant, validFrom: '1600000000', validUntil: '2200000000' } })])
    expect(Number(window.validFrom)).toBeGreaterThan(1600000000)
    expect(window.validUntil).toBe('2100000000')
    expect(licenseWindow([]).validUntil).toBe('Infinity')
  })

  it('validates and applies permissions', () => {
    const permission = {
      signature: 'signature',
      response: { price: '100' },
      stemId: listing().id,
      buyer: 'GPAYER',
      campaignId: 'camp1',
      recipientId: 'recp1',
      label: 'Client / Campaign',
    }
    const licensing = { client: 'Client', campaign: 'Campaign', ids: { campaignId: 'camp1', recipientId: 'recp1' } }
    const result = applyPermission(listing(), permission as never, 'GPAYER', licensing as never)
    expect(result.agreement).toBe('Permission agreement')
    expect(result.grantSignature).toBe('signature')
    expect(mocks.privateLicense).toHaveBeenCalled()

    for (const bad of [
      { ...permission, signature: '' },
      { ...permission, response: undefined },
      { ...permission, stemId: 'other' },
      { ...permission, buyer: 'other' },
      { ...permission, campaignId: 'other' },
      { ...permission, recipientId: 'other' },
      { ...permission, label: 'other' },
    ]) {
      expect(() => applyPermission(listing(), bad as never, 'GPAYER', licensing as never)).toThrow(
        'This permission belongs to another buyer, recording or campaign.',
      )
    }
  })

  it('validates listings and previews audio', async () => {
    expect(() => validateListing(listing())).not.toThrow()
    expect(() => validateListing(listing({ title: 123 }))).toThrow('Could not verify this catalog.')
    expect(() => validateListing(listing({ id: 'bad' }))).toThrow()
    const original = listing().grant.allowedFlags
    expect(original).toBe(127)

    mocks.fetch.mockResolvedValueOnce({
      ok: true,
      headers: { get: () => '100' },
      blob: async () => new Blob([new Uint8Array([1])]),
    })
    const result = await preview(listing())
    expect(result.listing.id).toBe(listing().id)
    expect(result.frames).toBe(96000)

    mocks.fetch.mockResolvedValueOnce({
      ok: false,
      headers: { get: () => null },
      blob: async () => new Blob([]),
    })
    await expect(preview(listing())).rejects.toThrow('Recording unavailable.')

    mocks.fetch.mockResolvedValueOnce({
      ok: true,
      headers: { get: () => '999999999' },
      blob: async () => new Blob([]),
    })
    await expect(preview(listing())).rejects.toThrow('Recording unavailable.')

    mocks.fetch.mockResolvedValueOnce({
      ok: true,
      headers: { get: () => '1' },
      blob: async () => new Blob([new Uint8Array([1])]),
    })
    mocks.importRecording.mockResolvedValueOnce({ id: 'hash1', frames: 1, channels: 1, pcm: new Uint8Array(2) })
    await expect(preview(listing())).rejects.toThrow('Preview format changed.')
  })

  it('publishes recordings and validates inputs', async () => {
    mocks.request.mockResolvedValueOnce({ id: listing().id })
    mocks.importRecording.mockResolvedValueOnce({ id: 'source-hash' })
    await publishRecording(
      new File([new Uint8Array([1])], 'mix.wav'),
      wallet,
      'Mira',
      '2',
      'Agreement text',
      '2030-01-01',
      127,
      { genre: 'House', bpm: 120, musicalKey: 'C major' },
    )
    expect(mocks.request).toHaveBeenCalledWith('stems', expect.any(FormData), 'POST', '/api/v3/')
    const form = mocks.request.mock.calls[0]![1] as FormData
    expect(String(form.get('metadata'))).toContain('"title":"mix"')
    expect(mocks.verifyLicenseGrant).toHaveBeenCalled()
    expect(mocks.licenseGrantDigest).toHaveBeenCalled()

    const invalid = [
      ['0', '2030-01-01', 'Mira', 'Agreement'],
      ['2', '2000-01-01', 'Mira', 'Agreement'],
      ['2', '2030-01-01', ' ', 'Agreement'],
      ['2', '2030-01-01', 'Mira', ' '],
      ['2', 'not-a-date', 'Mira', 'Agreement'],
    ]
    for (const [price, until, artist, agreement] of invalid) {
      await expect(publishRecording(new File([], 'mix.wav'), wallet, artist!, price!, agreement!, until!, 127, { genre: 'House' })).rejects.toThrow(
        'Enter an artist, positive price, future end date and agreement.',
      )
    }
    mocks.verifyLicenseGrant.mockReturnValueOnce(false)
    await expect(
      publishRecording(new File([], 'mix.wav'), wallet, 'Mira', '2', 'Agreement', '2030-01-01', 127, { genre: 'House' }),
    ).rejects.toThrow('Invalid recording signature.')
  })

  it('resets edits for each right bit', () => {
    const session = {
      sources: [{ frames: 1000 }, { frames: 2000 }],
      tracks: [
        { gain: 500, pan: 0.4, mute: true },
        { gain: 600, pan: 0.2, mute: true },
      ],
      clips: [
        { source: 0, track: 0, from: 10, to: 90, start: 30, fadeIn: 5, fadeOut: 6 },
        { source: 0, track: 1, from: 20, to: 80, start: 40, fadeIn: 1, fadeOut: 2 },
        { source: 1, track: 1, from: 0, to: 50, start: 0, fadeIn: 0, fadeOut: 0 },
      ],
    }
    const loop = resetEdit(session as never, 0, 256)
    expect(loop.clips).toHaveLength(2)
    expect(loop.tracks).toHaveLength(2)
    expect(resetEdit(session as never, 0, 512).tracks[0]!.pan).toBe(0)
    expect(resetEdit(session as never, 0, 32).tracks[0]).toMatchObject({ mute: false, gain: 500 })
    expect(resetEdit(session as never, 0, 16).tracks[0]!.gain).toBe(65536)
    const trimmed = resetEdit(session as never, 0, 4)
    expect(trimmed.clips[0]).toMatchObject({ from: 0, to: 1000 })
    expect(resetEdit(session as never, 0, 16).clips[0]).toMatchObject({ fadeIn: 0, fadeOut: 0 })
    expect(resetEdit(session as never, 0, 8).clips[0]).toMatchObject({ start: 0 })
    expect(resetEdit(session as never, 0, 999)).toEqual(session)
  })

  it('deduplicates in-flight listings calls, caches by query, and supports force/invalidate', async () => {
    invalidateListings()
    let resolveRows!: (rows: Listing[]) => void
    const inflight = new Promise<Listing[]>((resolve) => {
      resolveRows = resolve
    })
    mocks.request.mockReturnValueOnce(inflight)
    const first = listings('checkout=1')
    const second = listings('checkout=1')
    expect(first).toBe(second)
    expect(mocks.request).toHaveBeenCalledTimes(1)
    resolveRows([listing()])
    expect(await first).toHaveLength(1)
    expect(await listings('checkout=1')).toHaveLength(1)
    expect(mocks.request).toHaveBeenCalledTimes(1)

    mocks.request.mockResolvedValueOnce([listing()])
    await listings('checkout=1', true)
    expect(mocks.request).toHaveBeenCalledTimes(2)

    invalidateListings()
    mocks.request.mockRejectedValueOnce(new Error('offline'))
    await expect(listings('checkout=1')).rejects.toThrow('offline')
    mocks.request.mockResolvedValueOnce([listing()])
    expect(await listings('checkout=1')).toHaveLength(1)
    expect(mocks.request).toHaveBeenCalledTimes(4)
  })

  it('renews a mix from listings and checks the saved recipe', async () => {
    mocks.fetch.mockResolvedValue({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([new Uint8Array([1])]),
    })
    const row = listing()
    const second = listing({
      id: '22222222-2222-2222-2222-222222222222',
      grant: { ...listing().grant, source: 'hash2', payee: 'payee2', musician: 'musician2' },
    })
    mocks.request.mockResolvedValueOnce([row, second])
    const renewed = await renewMix(savedOrder() as never)
    expect(renewed.sources).toHaveLength(2)
    expect(mocks.request).toHaveBeenCalledWith('stems?checkout=1', undefined, 'GET', '/api/v3/')

    mocks.request.mockResolvedValueOnce([])
    await expect(renewMix(savedOrder() as never)).rejects.toThrow('A recording is no longer listed.')
  })

  it('collects deliverables, cuts and signatures', async () => {
    mocks.fetch.mockResolvedValue({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([new Uint8Array([1])]),
    })
    const progress = vi.fn()
    const delivered = await collect(savedOrder() as never, wallet, progress)
    expect(delivered).toMatchObject({
      txHash: 'txhash',
      orderId: 'order-1',
      orderDigest: '01',
      ledger: 42,
      recordings: 2,
      blocks: expect.any(Function),
      signCut: expect.any(Function),
      signedCuts: expect.any(Function),
      edition: expect.any(String),
    })
    expect(mocks.db.orders.update).toHaveBeenCalledWith('txhash', expect.objectContaining({ state: 'settled', ledger: 42 }))
    expect(progress).toHaveBeenCalledWith(expect.stringContaining('Payment confirmed'), 'receipt')
    mocks.inspectRecording.mockReturnValue('{"digest":"cut-digest"}')

    // signCut validates signer, flags, blocks, and saves a cut.
    const candidate = new Uint8Array([0, 1, 0, 0, 0, 0, 0, 0])
    expect(() => delivered.signCut!(candidate, 'wav' as never, { ...wallet, account: 'other' } as never)).toThrow(
      'Reconnect the purchasing wallet.',
    )
    expect(() => delivered.signCut!(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]), 'wav' as never, wallet)).toThrow('Reconnect the purchasing wallet.')
    mocks.editionBlockers.mockReturnValueOnce(['blocked edit'])
    expect(() => delivered.signCut!(candidate, 'wav' as never, wallet)).toThrow('blocked edit')
    mocks.arrangementInputsResult = '{"flags":[255,3]}'
    expect(() => delivered.signCut!(candidate, 'wav' as never, wallet)).toThrow('The signed terms do not cover this arrangement.')
    mocks.arrangementInputsResult = '{"flags":[3,3]}'
    mocks.db.orders.get.mockResolvedValueOnce({ digest: '01', cuts: [] })
    mocks.db.orders.get.mockResolvedValueOnce({ digest: '01', cuts: [] })
    const cutResult = await delivered.signCut!(candidate, 'wav' as never, wallet)
    expect(cutResult.saved.state).toBe('settled')
    expect(delivered.blocks!(candidate)).toEqual([])

    // Existing cut reuses its signature and format.
    mocks.db.orders.get.mockResolvedValueOnce({ digest: '01', cuts: [{ editionDigest: '02', format: 'mp3', signature: 'old' }] })
    mocks.db.orders.get.mockResolvedValueOnce({ digest: '01', cuts: [{ editionDigest: '02', format: 'mp3', signature: 'old' }] })
    const existing = await delivered.signCut!(candidate, 'wav' as never, wallet)
    expect(existing.edition).toBe('wav-02')

    // Edits identical to the master are rejected.
    mocks.inspectRecording.mockReturnValueOnce('{"digest":"master-digest"}')
    await expect(delivered.signCut!(candidate, 'wav' as never, wallet)).rejects.toThrow(
      'This edit sounds identical to the original master.',
    )
  })

  it('handles collect validation, lookup, expiry and evidence retry paths', async () => {
    mocks.fetch.mockResolvedValue({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([new Uint8Array([1])]),
    })
    await expect(collect(savedOrder({ state: 'failed', proof: new Uint8Array([1]) }) as never, wallet, vi.fn())).rejects.toThrow(
      'This checkout failed.',
    )
    await expect(
      collect(savedOrder({ digest: 'ff' }) as never, wallet, vi.fn()),
    ).rejects.toThrow('Check the paying wallet and order.')

    // Pending state: lookup confirms and marks settled.
    mocks.lookup.mockResolvedValueOnce({ txHash: 'txhash', sequence: '1', stage: 'confirmed', ledger: 42 })
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 42, reason: null, retryAfterSeconds: null })
    mocks.request.mockResolvedValueOnce([])
    const pending = await collect(savedOrder({ state: 'pending', proof: undefined }) as never, wallet, vi.fn())
    expect(pending.txHash).toBe('txhash')

    // Failed transaction.
    mocks.request.mockResolvedValueOnce([])
    mocks.lookup.mockResolvedValueOnce({ txHash: 'txhash', sequence: '1', stage: 'failed' })
    await expect(collect(savedOrder({ state: 'pending', proof: undefined }) as never, wallet, vi.fn())).rejects.toThrow('Transaction failed.')

    // Catalog order located path.
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.request.mockResolvedValueOnce([
      { tx_hash: 'txhash', order_digest: '01', order_id: 'order-1', ledger: 12 },
    ])
    const located = await collect(savedOrder({ state: 'pending' }) as never, wallet, vi.fn())
    expect(located.txHash).toBe('txhash')

    // Missing proof via receipt collector, including 404 register.
    mocks.request.mockResolvedValueOnce([])
    mocks.receiptStatus.mockRejectedValueOnce(new ReceiptError(404, null))
    mocks.receiptRegister.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 42, reason: null, retryAfterSeconds: null })
    mocks.receiptBundle.mockResolvedValueOnce(new Uint8Array([8]))
    const noProof = await collect(savedOrder({ proof: undefined }) as never, wallet, vi.fn())
    expect(noProof.txHash).toBe('txhash')

    // Blocked receipt.
    mocks.request.mockResolvedValueOnce([])
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'blocked', ledger: null, reason: 'failed', retryAfterSeconds: null })
    await expect(collect(savedOrder({ proof: undefined, state: 'pending' }) as never, wallet, vi.fn())).rejects.toThrow(
      /Receipt blocked\./,
    )

    // Expired absent marker.
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.request.mockResolvedValueOnce([])
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null })
    mocks.marker.mockResolvedValueOnce({ state: 'absent', closeTime: 9999999999 })
    await expect(collect(savedOrder({ state: 'pending', expires: 1, proof: undefined }) as never, wallet, vi.fn())).rejects.toThrow(
      'Checkout expired without payment.',
    )
  })

  it('stops polling and preserves the hash when confirmed delivery is blocked', async () => {
    mocks.request.mockResolvedValueOnce([])
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'blocked', ledger: null, reason: 'unsupported', retryAfterSeconds: null })
    await expect(collect(savedOrder({ proof: undefined, state: 'pending' }) as never, wallet, vi.fn()))
      .rejects.toThrow(/Payment confirmed.*blocked.*unsupported.*txhash.*do not pay again/)
    expect(mocks.receiptStatus).toHaveBeenCalledTimes(1)
  })

  it('purchases mixes through checkout and validates limits', async () => {
    const second = listing({
      id: '22222222-2222-2222-2222-222222222222',
      grant: { ...listing().grant, source: 'hash2', payee: 'payee2', musician: 'musician2' },
    })
    mocks.request.mockResolvedValue([listing(), second])
    const session = {
      sources: [
        { listing: listing(), clips: [] },
        { listing: second, clips: [] },
      ],
      tracks: [],
      clips: [],
    }
    const first = await purchaseMix(session as never, wallet, { client: 'Client', campaign: 'Campaign' } as never, 'proj-1')
    expect(first).toMatchObject({ state: 'pending', txHash: 'txhash', account: 'GPAYER' })
    expect(mocks.db.orders.add).toHaveBeenCalled()

    await expect(purchaseMix({ sources: [] } as never, wallet, { client: 'C', campaign: 'C' } as never, 'p')).rejects.toThrow(
      'Choose 1 to 16 licensed recordings.',
    )
    await expect(
      purchaseMix({ sources: [{ listing: undefined }] } as never, wallet, { client: 'C', campaign: 'C' } as never, 'p'),
    ).rejects.toThrow('Choose published recordings for checkout.')
    await expect(
      purchaseMix(
        { sources: [{ listing: listing({ grant: { ...listing().grant, payee: 'GPAYER' } }) }] } as never,
        wallet,
        { client: 'C', campaign: 'C' } as never,
        'p',
      ),
    ).rejects.toThrow('Include a paid recording from another wallet.')
    const approvalListing = listing({ grant: { ...listing().grant, allowedFlags: 2 } })
    const approvalSession = {
      sources: [{ listing: approvalListing, clips: [] }, { listing: second, clips: [] }],
      tracks: [],
      clips: [],
    }
    mocks.request.mockResolvedValue([approvalListing, second])
    mocks.arrangementInputsResult = '{"flags":[129,0],"commitment":"commit"}'
    await expect(
      purchaseMix(approvalSession as never, wallet, { client: 'C', campaign: 'C' } as never, 'p'),
    ).rejects.toThrow('needs approval before you can license this mix.')
    const editListing = listing({ grant: { ...listing().grant, allowedFlags: 3 } })
    const editSession = {
      sources: [{ listing: editListing, clips: [] }, { listing: second, clips: [] }],
      tracks: [],
      clips: [],
    }
    mocks.request.mockResolvedValue([editListing, second])
    mocks.arrangementInputsResult = '{"flags":[15,3],"commitment":"commit"}'
    await expect(
      purchaseMix(editSession as never, wallet, { client: 'C', campaign: 'C' } as never, 'p'),
    ).rejects.toThrow('does not allow these edits')
    mocks.arrangementInputsResult = '{"flags":[3,3],"commitment":"commit"}'
    const withPermission = [
      { list: listing() },
    ]
    // Signed permission mismatch.
    mocks.privateLicense.mockReturnValueOnce({
      grant: { checkout: 'checkout', source: 'hash1', payee: 'payee1', minPrice: '20000000', allowedFlags: 127 },
      terms: { agreement: 'Permission', initialRecipe: 'other' },
    })
    mocks.request.mockResolvedValue([listing(), second])
    await expect(
      purchaseMix(
        session as never,
        wallet,
        { client: 'C', campaign: 'C', ids: { campaignId: 'camp1', recipientId: 'recp1' } } as never,
        'p',
        undefined,
        [
          {
            signature: 'sig',
            response: { price: '20' },
            stemId: listing().id,
            buyer: 'GPAYER',
            campaignId: 'camp1',
            recipientId: 'recp1',
            label: 'C / C',
          },
        ] as never,
      ),
    ).rejects.toThrow('was signed for a different arrangement.')
    mocks.history.mockResolvedValueOnce([{ state: 'pending' }])
    await expect(purchaseMix(session as never, wallet, { client: 'C', campaign: 'C' } as never, 'p')).rejects.toThrow(
      'Resolve the pending checkout before paying again.',
    )
    expect(withPermission).toHaveLength(1)
  })

  it('recovers a pending order after lost connection on broadcast without a second charge', async () => {
    const second = listing({
      id: '22222222-2222-2222-2222-222222222222',
      grant: { ...listing().grant, source: 'hash2', payee: 'payee2', musician: 'musician2' },
    })
    const third = listing({
      id: '33333333-3333-3333-3333-333333333333',
      grant: { ...listing().grant, source: 'hash3', payee: 'payee3', musician: 'musician3' },
    })
    let stored: Record<string, unknown> | undefined
    mocks.db.orders.add.mockImplementationOnce(async (row: Record<string, unknown>) => {
      stored = row
    })
    mocks.db.orders.get.mockImplementation(async (id: string) => (stored?.txHash === id ? stored : null))
    mocks.history.mockImplementation(async () => (stored ? [stored] : []))
    mocks.request.mockResolvedValue([listing(), second, third])
    mocks.arrangementInputsResult = '{"flags":[3,3,3],"commitment":"commit"}'
    mocks.broadcast.mockRejectedValueOnce(new Error('Connection lost after signing'))

    const session = {
      sources: [
        { listing: listing(), clips: [] },
        { listing: second, clips: [] },
        { listing: third, clips: [] },
      ],
      tracks: [],
      clips: [],
    }
    const pending = await purchaseMix(
      session as never,
      wallet,
      { client: 'Client', campaign: 'Northstar Spring' } as never,
      'proj-recovery',
    )
    expect(pending.state).toBe('pending')
    expect(pending.order.purchase.items.map((item) => item.payee)).toEqual(['payee1', 'payee2', 'payee3'])
    expect(mocks.walletSign).toHaveBeenCalledTimes(1)
    expect(mocks.broadcast).toHaveBeenCalledTimes(1)
    expect(mocks.lockCheckout).toHaveBeenCalledBefore(mocks.walletSign)
    expect(stored).toMatchObject({ txHash: pending.txHash, state: 'pending' })

    // Retrying checkout while pending must fail before signing or broadcasting again.
    await expect(
      purchaseMix(session as never, wallet, { client: 'Client', campaign: 'Northstar Spring' } as never, 'proj-recovery'),
    ).rejects.toThrow('Resolve the pending checkout before paying again.')
    expect(mocks.walletSign).toHaveBeenCalledTimes(1)
    expect(mocks.broadcast).toHaveBeenCalledTimes(1)

    // Reopen the saved pending order and recover the original receipt without a second charge.
    mocks.fetch.mockResolvedValue({
      ok: true,
      headers: { get: () => null },
      blob: async () => new Blob([new Uint8Array([1])]),
    })
    mocks.importRecording.mockImplementation(async (file: File) => {
      const map: Record<string, string> = {
        [listing().id]: 'hash1',
        [second.id]: 'hash2',
        [third.id]: 'hash3',
      }
      return {
        id: map[file.name] ?? 'hash1',
        name: file.name,
        frames: 96000,
        channels: 2,
        pcm: new Uint8Array(32),
      }
    })
    mocks.lookup.mockResolvedValueOnce({ txHash: 'txhash', sequence: '1', stage: 'confirmed', ledger: 42 })
    mocks.request.mockResolvedValueOnce([])
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 42, reason: null, retryAfterSeconds: null })
    mocks.receiptBundle.mockResolvedValueOnce(new Uint8Array([8, 8]))

    const delivered = await collect(pending, wallet, vi.fn())
    expect(delivered.txHash).toBe(pending.txHash)
    expect(delivered.ledger).toBe(42)
    expect(delivered.recordings).toBe(3)
    expect(mocks.broadcast).toHaveBeenCalledTimes(1)
    expect(mocks.verifyArrangement).toHaveBeenCalled()
    expect(mocks.db.orders.update).toHaveBeenCalledWith(
      pending.txHash,
      expect.objectContaining({ state: 'settled', ledger: 42, proof: new Uint8Array([8, 8]) }),
    )
  })

  it('covers collect conflict/mismatch, resetEdit, validateListing, and licenseWindow edges', async () => {
    expect(licenseWindow([listing()])).toBeDefined()
    expect(packName(listing({ tags: [] }))).toBeUndefined()
    expect(resetEdit({
      sources: [{ listing: listing() }],
      tracks: [{ gain: 100, pan: 0, mute: false }],
      clips: [{ source: 0, track: 0, start: 0, from: 0, to: 48000 }],
    } as never, 0, 256)).toBeDefined()

    // validateListing throws on bad grant networkId
    expect(() => validateListing(listing({ grant: { ...listing().grant, networkId: 'bad' } }))).toThrow()

    // collect: conflict in catalog orders
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.request.mockResolvedValueOnce([{ tx_hash: 'txhash', order_id: 'other', order_digest: '01', ledger: 12 }])
    await expect(collect(savedOrder({ state: 'pending', proof: undefined }) as never, wallet, vi.fn())).rejects.toThrow(/conflict|belongs/i)

    // collect: marker conflict
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.request.mockResolvedValueOnce([])
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null })
    mocks.marker.mockResolvedValueOnce({ state: 'conflict' })
    await expect(collect(savedOrder({ state: 'pending', expires: 1, proof: undefined }) as never, wallet, vi.fn())).rejects.toThrow(/another purchase/i)

    // collect: waiting_archive status with available retry
    mocks.lookup.mockResolvedValueOnce(null)
    mocks.request.mockResolvedValueOnce([])
    mocks.receiptStatus.mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 12, reason: null, retryAfterSeconds: null })
    mocks.receiptBundle.mockResolvedValueOnce('bad-type')
    await expect(collect(savedOrder({ state: 'pending', proof: undefined }) as never, wallet, vi.fn())).rejects.toThrow()

    // invalidateListings resets cache
    invalidateListings()
    mocks.request.mockResolvedValueOnce([listing()])
    expect(await listings()).toHaveLength(1)
  })

  it('uses singular "1 paid recording" and plural "2 paid recordings" during archive polling and verification', async () => {
    vi.useFakeTimers()
    try {
      const progress = vi.fn()
      const single = savedOrder({
        state: 'pending',
        proof: undefined,
        ids: ['stem-1'],
        order: {
          ...savedOrder().order,
          purchase: {
            ...savedOrder().order.purchase,
            items: [
              { slot: 0, payee: 'payee1', price: '10000000', source: 'hash1' },
              { slot: 1, payee: 'GPAYER', price: '0', source: 'hash2' },
            ],
          },
        },
      })
      mocks.lookup.mockResolvedValueOnce({ txHash: 'txhash', sequence: '1', stage: 'confirmed', ledger: 42 })
      mocks.request.mockResolvedValueOnce([])
      mocks.receiptStatus
        .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'waiting_archive', ledger: 42, reason: null, retryAfterSeconds: 5 })
        .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 42, reason: null, retryAfterSeconds: null })
      mocks.receiptBundle.mockResolvedValueOnce(new Uint8Array([8, 8]))
      mocks.fetch.mockResolvedValue({ ok: true, headers: { get: () => null }, blob: async () => new Blob([new Uint8Array([1])]) })
      mocks.importRecording.mockResolvedValueOnce({ id: 'hash1', name: 'stem-1', frames: 96000, channels: 2, pcm: new Uint8Array(32) })

      const task = collect(single as never, wallet, progress)
      await vi.runAllTimersAsync()
      await task
      expect(progress).toHaveBeenCalledWith(
        expect.stringContaining('1 paid recording. Waiting for the Stellar archive.'),
        'receipt',
        expect.any(Number),
      )
      expect(progress).toHaveBeenCalledWith(
        expect.stringContaining('1 paid recording. Checking ledger evidence…'),
        'receipt',
      )

      const pluralProgress = vi.fn()
      const plural = savedOrder({
        state: 'pending',
        proof: undefined,
        ids: ['stem-1'],
        order: {
          ...savedOrder().order,
          purchase: {
            ...savedOrder().order.purchase,
            items: [
              { slot: 0, payee: 'payee1', price: '10000000', source: 'hash1' },
              { slot: 1, payee: 'payee2', price: '20000000', source: 'hash2' },
            ],
          },
        },
      })
      mocks.lookup.mockResolvedValueOnce({ txHash: 'txhash', sequence: '1', stage: 'confirmed', ledger: 42 })
      mocks.request.mockResolvedValueOnce([])
      mocks.receiptStatus
        .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'waiting_archive', ledger: 42, reason: null, retryAfterSeconds: 5 })
        .mockResolvedValueOnce({ profile: 'profile', txHash: 'txhash', state: 'available', ledger: 42, reason: null, retryAfterSeconds: null })
      mocks.receiptBundle.mockResolvedValueOnce(new Uint8Array([8, 8]))
      mocks.importRecording.mockResolvedValueOnce({ id: 'hash1', name: 'stem-1', frames: 96000, channels: 2, pcm: new Uint8Array(32) })

      const pluralTask = collect(plural as never, wallet, pluralProgress)
      await vi.runAllTimersAsync()
      await pluralTask
      expect(pluralProgress).toHaveBeenCalledWith(
        expect.stringContaining('2 paid recordings. Waiting for the Stellar archive.'),
        'receipt',
        expect.any(Number),
      )
      expect(pluralProgress).toHaveBeenCalledWith(
        expect.stringContaining('2 paid recordings. Checking ledger evidence…'),
        'receipt',
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
