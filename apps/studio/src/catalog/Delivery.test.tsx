// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  exportEdition: vi.fn(),
  recover: vi.fn(),
  openVerifier: vi.fn(),
  paymentSummary: vi.fn(),
  close: vi.fn(),
  refreshOrders: vi.fn(),
}))

vi.mock('./OrderSummary', () => ({ OrderSummary: () => <div>OrderSummary</div> }))
vi.mock('./RecordingCover', () => ({ RecordingCover: () => <span>Cover</span> }))
vi.mock('../timeline/Turntable', () => ({ Turntable: () => null }))
vi.mock('./LicenseFace', () => ({
  LicenseFace: ({ recuts, recutNote }: { recuts: boolean; recutNote?: string }) => (
    <div>License face {String(recuts)} {recutNote}</div>
  ),
  PayoutTotal: () => <div>Payout total</div>,
}))
vi.mock('./api', () => ({
  download: mocks.download,
  enc: (value: unknown) => new TextEncoder().encode(JSON.stringify(value)),
  issue: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock('./payment', () => ({
  exportEdition: mocks.exportEdition,
  recover: mocks.recover,
}))
vi.mock('../recut/eligibility', () => ({
  recutEligibility: () => ({ allowed: true, blockers: [] }),
}))
vi.mock('@stemproof/stellar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@stemproof/stellar')>()),
  paymentSummary: mocks.paymentSummary,
}))
vi.mock('@stemproof/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stemproof/ui')>()
  return {
    ...actual,
    openVerifier: mocks.openVerifier,
    reviewKit: () => new Uint8Array([9]),
    purchaseFileName: (hash: string, kind: string, options?: { recut?: boolean; digest?: string }) =>
      kind + '-' + hash.slice(0, 4) + (options?.recut ? '-recut' : '') + (options?.digest ? '-' + options.digest : '') + '.' + (kind === 'brief' ? 'json' : 'bin'),
    purchaseReference: (hash: string) => 'ref-' + hash.slice(0, 4),
  }
})

import { ComplianceExport, Delivery } from './Delivery'

const entryTxHash = 'abcdef1234567890'
const entry = {
  editionDigest: 'edition',
  masterDigest: 'master',
  order: {
    purchase: {
      payer: 'GBUYER',
      orderId: 'order-1',
      items: [{ slot: 0, payee: 'GPAYEE', price: '10000000', source: 'source' }],
    },
    privateTerms: [{ flags: 63, editor: 'editor' }],
  },
  clientName: 'Client',
  campaignName: 'Campaign',
  brief: { label: 'Campaign / Launch', campaignId: 'campaign', recipientId: 'recipient', useAt: '1800000000' },
  mix: { masterFrames: 400_000 },
  stems: [
    { id: 'stem-1', title: 'Warm Drums', artistName: 'Mira', grant: { source: 'source', slot: 0 } },
    { id: 'stem-2', title: 'Bright Keys', artistName: 'Nova', grant: { source: 'source-2', slot: 1 } },
  ],
  masters: [{ frames: 400_000, pcm: new Uint8Array([1, 2]) }],
  digest: 'digest',
  txHash: entryTxHash,
  created: 1_700_000_000_000,
  account: 'GBUYER',
  expires: 1_900_000_000,
  attempt: { stage: 'confirmed', ledger: 123 },
  proof: new Uint8Array([1, 2, 3]),
  setup: { policy: new Uint8Array([4]), validators: new Uint8Array([5]) },
} as never

beforeEach(() => {
  vi.clearAllMocks()
  mocks.recover.mockResolvedValue(undefined)
  mocks.exportEdition.mockResolvedValue({
    bytes: new Uint8Array([7, 8]),
    digest: 'new-digest',
    reference: 'new-reference',
  })
  mocks.paymentSummary.mockReturnValue({
    transfers: [
      { slot: 0, payee: 'GPAYEE', price: '10000000', before: '0', after: '1' },
      { slot: 1, payee: 'GBUYER', price: '5000000', before: '0', after: '0' },
    ],
    feeStroops: '100',
  })
  mocks.openVerifier.mockResolvedValue(undefined)
})
afterEach(() => cleanup())

describe('Delivery', () => {
  it('exports every WAV variant and opens review files and verifier', async () => {
    render(
      <Delivery
        entry={entry}
        wallet={{ account: 'GBUYER' } as never}
        close={mocks.close}
        refreshOrders={mocks.refreshOrders}
      />,
    )
    expect(screen.getByText('Settled · Ledger 123')).toBeTruthy()
    expect(screen.getByText('Verified Lossless Master')).toBeTruthy()
    expect(screen.getByText('Musician payouts')).toBeTruthy()
    expect(screen.getByText('Network fee')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Download listening WAV' }))
    await waitFor(() => expect(mocks.exportEdition).toHaveBeenCalledWith(expect.objectContaining({ txHash: entryTxHash }), { account: 'GBUYER' }, false, 'listening'))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Download private evidence backup' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Download private evidence backup' }))
    await waitFor(() => expect(mocks.exportEdition).toHaveBeenCalledWith(expect.objectContaining({ txHash: entryTxHash }), { account: 'GBUYER' }, false, 'backup'))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Download 6s private licensed WAV' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Download 6s private licensed WAV' }))
    await waitFor(() => expect(mocks.exportEdition).toHaveBeenCalledWith(expect.objectContaining({ txHash: entryTxHash }), { account: 'GBUYER' }, true, 'private'))
    const verifier = await screen.findByRole('button', { name: 'Open in verifier' })
    fireEvent.click(verifier)
    expect(mocks.openVerifier).toHaveBeenCalledWith(expect.objectContaining({
      origin: 'studio',
      wav: expect.any(File),
      brief: expect.any(File),
      policy: expect.any(File),
      validators: expect.any(File),
    }))
    fireEvent.click(screen.getByRole('button', { name: /Download campaign brief/ }))
    expect(mocks.download).toHaveBeenCalledWith(expect.stringContaining('brief'), expect.any(Uint8Array))
    fireEvent.click(screen.getByRole('button', { name: /Download review kit/ }))
    expect(mocks.download).toHaveBeenCalledWith(expect.stringContaining('review-kit'), new Uint8Array([9]))
    expect(mocks.download).toHaveBeenCalledWith(expect.stringContaining('listening'), expect.any(Uint8Array))
    expect(mocks.refreshOrders).not.toHaveBeenCalled()
  })
})

describe('ComplianceExport cancel messaging', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('distinguishes post-payment regeneration cancellation from pre-payment cancellation', async () => {
    class MockWorker {
      onmessage: ((e: MessageEvent) => void) | null = null
      onerror: (() => void) | null = null
      postMessage() {}
      terminate() {}
    }
    vi.stubGlobal('Worker', MockWorker)

    const { rerender } = render(
      <ComplianceExport
        input={() => ({}) as never}
        brief="brief-hex"
        order="order-1"
        receipt={new Uint8Array([1, 2, 3])}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Redacted compliance export' }))
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate proof' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('Proof regeneration cancelled. Existing receipt is unchanged.')).toBeTruthy()

    rerender(
      <ComplianceExport
        input={() => ({}) as never}
        brief="brief-hex"
        order="order-1"
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Generate proof' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(await screen.findByText('Cancelled. No payment sent.')).toBeTruthy()
  })

  it('surfaces detailed save errors and falls back when error message is empty', async () => {
    const save = vi.fn()
      .mockRejectedValueOnce(new Error('Proof upload failed (HTTP 422): Unverified order.'))
      .mockRejectedValueOnce(new Error('Network down'))
      .mockRejectedValueOnce(new Error(''))

    render(
      <ComplianceExport
        brief="brief-hex"
        order="order-1"
        receipt={new Uint8Array([1, 2, 3])}
        save={save}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Redacted compliance export' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save proof privately' }))
    expect(await screen.findByText('Proof upload failed (HTTP 422): Unverified order. Download the redacted file or retry.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Save proof privately' }))
    expect(await screen.findByText('Network down. Download the redacted file or retry.')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Save proof privately' }))
    expect(await screen.findByText('Could not save. Download the redacted file or retry.')).toBeTruthy()
  })
})
