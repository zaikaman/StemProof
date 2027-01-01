// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  download: vi.fn(),
  recordDownload: vi.fn(),
  backupMix: vi.fn(async () => new Uint8Array([1, 2])),
  restoreMix: vi.fn(async () => {}),
  productionPackage: vi.fn((prefix: string) => ({ name: prefix + '.zip', bytes: 'zip' })),
}))

vi.mock('./api', () => ({ download: mocks.download, isPreviewOnly: () => false }))
vi.mock('../workspace/campaignStore', () => ({ recordDownload: mocks.recordDownload }))
vi.mock('../workspace/store', () => ({ licenseStatus: () => ({ tone: 'warn', label: 'Expiring soon' }) }))
vi.mock('./arrangement', () => ({
  backupMix: mocks.backupMix,
  restoreMix: mocks.restoreMix,
  packName: () => undefined,
  editRights: [],
  previewUrl: (row: { id: string }) => '/preview/' + row.id,
}))
vi.mock('./LicenseFace', () => ({ LicenseFace: () => <div>Face</div> }))
vi.mock('./LicenseScreen', () => ({ Receipt: () => <div>Receipt</div> }))
vi.mock('./OrderSummary', () => ({ OrderSummary: () => <div>OrderSummary</div> }))
vi.mock('./RecordingCover', () => ({ RecordingCover: () => null }))
vi.mock('./ReportRecording', () => ({ ReportRecording: () => null }))
vi.mock('./audioConvert', () => ({ formats: '.wav', normalize: vi.fn() }))
vi.mock('./audioAnalysis', () => ({ analyzeAudio: vi.fn() }))
vi.mock('../audio/arrange', () => ({ importRecording: vi.fn() }))
vi.mock('../audio/levels', () => ({ levels: vi.fn(), formatDb: (n: number) => String(n) }))
vi.mock('@stemproof/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stemproof/ui')>()
  return {
    ...actual,
    PreviewPermission: ({ allowed, set }: { allowed: boolean; set: (value: boolean) => void }) => (
      <button onClick={() => set(!allowed)}>Toggle preview</button>
    ),
    productionPackage: mocks.productionPackage,
  }
})

import { MixDownloads, MixRecovery, Orders } from './MixLicense'

const saved = (overrides: Record<string, unknown> = {}) =>
  ({
    txHash: 'abcdef1234567890',
    state: 'settled',
    editionDigest: 'edition-digest',
    created: 1_700_000_000_000,
    brief: { label: 'Campaign brief' },
    artists: ['Mira', 'Mira', 'Devon'],
    titles: ['Warm Drums', 'Bright Keys'],
    ids: ['stem-1', 'stem-2'],
    order: {
      purchase: {
        items: [
          { slot: 0, price: '10000000' },
          { slot: 1, price: '20000000' },
        ],
      },
      privateTerms: [
        { validFrom: '1700000000', validUntil: '1900000000' },
        { validFrom: '1700000000', validUntil: '1900000000' },
      ],
    },
    ...overrides,
  }) as never

function delivery() {
  return {
    orderId: 'order-1',
    orderDigest: 'digest-1',
    txHash: 'tx-1',
    recipeHex: 'aabb',
    edition: 'ed1',
    frames: 48000,
    recordings: 1,
    ledger: 123,
    wav: new Uint8Array([1, 2]),
    backup: new Uint8Array([3, 4]),
    brief: new TextEncoder().encode('{"label":"Campaign"}'),
    policy: new TextEncoder().encode('{}'),
    validators: new TextEncoder().encode('list'),
    saved: undefined,
  } as never
}

let selectSpy: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  vi.clearAllMocks()
  mocks.productionPackage.mockImplementation((prefix: string) => ({ name: prefix + '.zip', bytes: 'zip' }))
  selectSpy = vi.spyOn(HTMLInputElement.prototype, 'select').mockImplementation(() => {})
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: vi.fn(async () => {}) },
    configurable: true,
  })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Orders and MixDownloads', () => {
  it('renders order statuses, splits and action callbacks', () => {
    const check = vi.fn()
    const renew = vi.fn()
    render(
      <Orders
        orders={[
          saved(),
          saved({ txHash: 'pending123', state: 'pending', editionDigest: undefined, digest: 'digest-x' }),
          saved({ txHash: 'failed123', state: 'failed', artists: undefined, titles: undefined, ids: ['one'] }),
          saved({ txHash: 'partial123', state: 'settled', proof: new Uint8Array([1]), artists: [], titles: [], ids: ['a', 'b'] }),
        ]}
        check={check}
        renew={renew}
      />,
    )
    expect(screen.getAllByText('Expiring soon').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Warm Drums · Mira, Bright Keys · Mira').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('Resume delivery')).toHaveLength(2)
    expect(screen.getAllByText('Open delivery')).toHaveLength(1)
    fireEvent.click(screen.getAllByText('Resume delivery')[0]!)
    expect(check).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByText('Open delivery'))
    expect(check).toHaveBeenCalledTimes(2)
    fireEvent.click(screen.getAllByText('New campaign')[0]!)
    expect(renew).toHaveBeenCalledTimes(1)
    expect(screen.queryAllByText('Resume delivery')).toHaveLength(2)
    expect(screen.queryAllByText('Open delivery')).toHaveLength(1)
    expect(screen.queryByText('Payment failed')).toBeTruthy()
    expect(screen.queryByText('Check payment status')).toBeTruthy()
    expect(screen.queryByText('Delivery ready')).toBeTruthy()

    cleanup()
    render(
      <Orders
        orders={[
          saved({
            txHash: 'artists1',
            state: 'pending',
            editionDigest: undefined,
            titles: undefined,
            artists: ['Mira', 'Mira', 'Devon'],
          }),
        ]}
        check={vi.fn()}
      />,
    )
    expect(screen.getByText('Mira ×2, Devon')).toBeTruthy()
  })

  it('downloads individual files and publishes or revokes client links', async () => {
    const publish = vi.fn()
    const revoke = vi.fn()
    const { rerender } = render(
      <MixDownloads
        files={delivery()}
        label="Campaign / 2026"
        link={undefined}
        publish={publish}
        revoke={revoke}
      />,
    )
    fireEvent.click(screen.getByText('Private delivery ZIP'))
    expect(mocks.download).toHaveBeenCalledWith('Campaign-2026-ed1.zip', expect.anything())
    expect(mocks.recordDownload).toHaveBeenCalledWith('tx-1', 'Private delivery ZIP')
    for (const name of ['master.wav', 'master.stpf', 'brief.json', 'policy.json', 'validators.toml']) {
      fireEvent.click(screen.getByText(name))
    }
    expect(mocks.download).toHaveBeenCalledTimes(6)
    expect(mocks.recordDownload).toHaveBeenCalledTimes(6)

    fireEvent.click(screen.getByText('Toggle preview'))
    fireEvent.click(screen.getByText('1 day'))
    fireEvent.click(screen.getByText('3 days'))
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByText('Create licensed link'))
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        projectTitle: 'Campaign / 2026',
        expiresInHours: 72,
        previewAllowed: true,
        versions: [expect.objectContaining({ label: 'Master · ed1', durationSeconds: 1 })],
        delivery: expect.objectContaining({ briefJson: '{"label":"Campaign"}', txHash: 'tx-1' }),
      }),
    )

    rerender(
      <MixDownloads
        files={delivery()}
        label="Campaign"
        link={{ token: 'tok', previewAllowed: true, expiresAt: 2_000_000_000 } as never}
        publish={publish}
        revoke={revoke}
      />,
    )
    expect(screen.getByText('Decision export · Receipt and approved preview')).toBeTruthy()
    const linkInput = screen.getByDisplayValue(/#review\/tok$/)
    fireEvent.focus(linkInput)
    expect(selectSpy).toHaveBeenCalled()
    selectSpy.mockClear()
    fireEvent.click(screen.getByText('Copy link'))
    await waitFor(() => expect(screen.getByText('Copied')).toBeTruthy())
    vi.mocked(navigator.clipboard.writeText).mockRejectedValueOnce(new Error('denied'))
    fireEvent.click(screen.getByText('Copied'))
    await waitFor(() => expect(selectSpy).toHaveBeenCalled())
    fireEvent.click(screen.getByText('Revoke link'))
    expect(revoke).toHaveBeenCalled()
  })

  it('backs up and restores purchases through MixRecovery', async () => {
    const refresh = vi.fn(async () => {})
    render(<MixRecovery account="wallet" orders={[saved()]} refresh={refresh} />)
    const form = document.querySelector('form')!
    Object.defineProperty(form, 'reset', { value: vi.fn(), configurable: true })
    fireEvent.change(document.querySelector('input[name="backup"]')!, {
      target: { files: [new File(['x'], 'purchase.sporder')] },
    })
    expect(screen.getByText('purchase.sporder')).toBeTruthy()
    const original = globalThis.FormData
    const controls = new Map<string, string>()
    class FakeFormData {
      constructor(_form?: unknown, _submitter?: unknown) {}
      get(name: string) {
        if (name === 'password') return 'long-passphrase'
        if (name === 'order') return controls.get('order') ?? null
        if (name === 'backup') {
          const file = controls.get('file')
          return file ? new File(['x'], file) : new File([], '')
        }
        return null
      }
    }
    vi.stubGlobal('FormData', FakeFormData as never)
    try {
      const setSubmitter = (order: string) => {
        controls.set('order', order)
        const submitter = document.createElement('button')
        Object.defineProperty(submitter, 'value', { value: order, configurable: true })
        fireEvent.submit(form, { submitter } as never)
      }
      const backup = screen.getByText(/Back up Campaign brief/)
      setSubmitter((backup as HTMLButtonElement).value)
      await waitFor(() => expect(mocks.backupMix).toHaveBeenCalled())
      await screen.findByText('Keep the recovery file and passphrase separately.')

      controls.delete('order')
      controls.set('file', 'purchase.sporder')
      fireEvent.submit(form)
      await waitFor(() => expect(mocks.restoreMix).toHaveBeenCalled())
      await screen.findByText('Order restored. Resume delivery to check payment without paying again.')
    } finally {
      vi.stubGlobal('FormData', original)
    }
  })
})
