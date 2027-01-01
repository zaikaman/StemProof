// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const listing = (id: string, overrides: Record<string, unknown> = {}) => ({
    id,
    title: 'Stem ' + id,
    artistName: 'Artist',
    seeded: false,
    frames: 48000,
    channels: 2,
    tags: [],
    genre: 'Rock',
    bpm: 120,
    musicalKey: 'C',
    agreement: 'Agreement text',
    grant: {
      networkId: 'net',
      checkout: 'checkout',
      nativeSac: 'sac',
      payee: 'GPAY',
      source: 'src-' + id,
      minPrice: '1000000',
      allowedFlags: 1023,
      validFrom: '0',
      validUntil: '9999999999',
      agreementDigest: 'digest',
    },
    grantSignature: 'sig',
    ...overrides,
  })
  const listing1 = listing('listing-1')
  const listing2 = listing('listing-2')
  const order = () => ({
    account: 'GUSER',
    txHash: 'tx1',
    digest: 'order-digest',
    order: { purchase: { items: [{ price: '1000000', payee: 'GPAY' }] } },
    ids: ['listing-1'],
    recipe: new Uint8Array([1, 2, 3]),
    brief: { label: 'Camp Brief', campaignId: 'camp', recipientId: 'rec', useAt: '100' },
    setup: {},
    expires: 9999999999,
    state: 'settled' as const,
    created: 100,
    projectId: 'project-1',
    artists: ['Artist'],
    titles: ['Stem listing-1'],
    editionDigest: 'ed1',
  })
  const sessionFixture = (sources?: unknown[], clips?: unknown[]) => ({
    sources: sources ?? [
      {
        id: 'take-1',
        name: 'Take One',
        frames: 48000,
        pcm: new Int16Array(8),
        channels: 1,
        listing: listing1,
      },
    ],
    tracks: [{ label: 'Track', gain: 100, pan: 0, mute: false }],
    clips: clips ?? [{ source: 0, track: 0, from: 0, to: 48000, start: 0 }],
  })
  const delivery = () => {
    const saved = { ...order(), editionDigest: 'ed1' }
    const value = {
      txHash: 'tx1',
      saved,
      files: [],
      signCut: vi.fn(async () => ({ txHash: 'tx1', saved: { ...saved, editionDigest: 'ed2' }, edition: 'master' })),
    }
    return value
  }
  const project = () => ({
    id: 'project-1',
    name: 'My mix',
    ready: true,
    licensing: {
      client: 'Client',
      campaign: 'Camp',
      ids: { campaignId: 'camp', recipientId: 'rec' },
    } as Record<string, unknown>,
    setLicensing: vi.fn((next: Record<string, unknown>) => {
      projectState.licensing = next
    }),
  })
  const projectState = project()
  return {
    listing1,
    listing2,
    order,
    delivery: delivery(),
    deliveryFactory: delivery,
    sessionFixture,
    session: sessionFixture(),
    project: projectState,
    invalid: false as boolean,
    picture: undefined as unknown,
    draft: 'blob:draft',
    walletState: null as unknown,
    permission: {
      stemId: 'listing-1',
      buyer: 'GUSER',
      campaignId: 'camp',
      recipientId: 'rec',
      label: 'Client / Camp',
      response: { price: '500000', grant: {}, signature: 'sig' },
    } as Record<string, unknown>,
    rights: ['1', '2'] as string[],
    publishFields: { genre: 'Rock', bpm: '120', key: 'C' },
    reviewInput: { projectTitle: 'My mix', campaignLabel: 'Camp', versions: [{ label: 'Draft' }] },
    // mocked functions
    onProject: vi.fn(),
    onSelection: vi.fn(),
    setPickerOpen: vi.fn(),
    setLicensing: vi.fn(),
    add: vi.fn(async () => {}),
    replace: vi.fn(),
    update: vi.fn(),
    newProject: vi.fn(async () => {}),
    seek: vi.fn(),
    // arrangement exports
    applyPermission: vi.fn((row: unknown) => row),
    renewMix: vi.fn(),
    editRights: [[1, 'Trim'], [2, 'Fade'], [4, 'Layering'], [8, 'Offset'], [16, 'Duck'], [64, 'Other']] as [number, string][],
    requiredEdits: vi.fn(() => 0),
    resetEdit: vi.fn((s: unknown) => s),
    licenseWindow: vi.fn(() => ({ validFrom: '0', validUntil: '9999999999' })),
    listings: vi.fn(async () => [listing1, listing2]),
    preview: vi.fn(async (row: Record<string, unknown>) => ({ id: 'preview-' + String(row.id), name: String(row.title), frames: 48000, pcm: new Int16Array(8), channels: 1, listing: row })),
    publishRecording: vi.fn(async () => {}),
    purchaseMix: vi.fn(async () => order()),
    collect: vi.fn(async () => mocks.delivery),
    history: vi.fn(async () => [order()]),
    // api / score / projects / ui
    isPreviewOnly: vi.fn(() => false),
    createReviewLink: vi.fn(async () => ({ id: 'link-1', token: 'tok1' })),
    listProducerReviews: vi.fn(async () => [] as unknown[]),
    hex: vi.fn(() => 'abcd'),
    revokeReviewLink: vi.fn(async () => {}),
    readBriefFile: vi.fn(async () => ({ label: 'Imported Brief', campaignId: 'camp', recipientId: 'rec', useAt: '100' })),
    listProjects: vi.fn(async () => [] as unknown[]),
    original: vi.fn(() => new File(['wav'], 'take.wav', { type: 'audio/wav' })),
    pack: vi.fn(() => ({ recipe: new Uint8Array([1, 2]) })),
    duration: vi.fn(() => 48000),
    channel: vi.fn(() => ({ label: 'New track', gain: 100, pan: 0, mute: false })),
    matchesScore: vi.fn(() => false),
    exportCues: vi.fn(),
    workingDifference: vi.fn(() => 'Matches'),
    draftIdentity: vi.fn(() => 'draft-id'),
    versionStatus: vi.fn(() => 'status'),
    formatXlm: vi.fn((value: string) => (value === '1000000' ? '0.1' : value === '0' ? '0' : String(value))),
    totalStroops: vi.fn((prices: string[]) => prices.reduce((sum, price) => sum + BigInt(price === '0' ? 0 : price), 0n)),
    formatUtcSeconds: vi.fn((value: unknown) => 'UTC:' + String(value)),
    unixSecondsToUtcInput: vi.fn((value: unknown) => 'input-' + String(value)),
    utcInputToUnixSeconds: vi.fn((value: string) => 'unix-' + value),
  }
})

vi.mock('@stemproof/ui', () => {
  const Dialog = {
    Root: ({ children, open, onOpenChange }: { children: React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) => (
      <>
        {children}
        {open && onOpenChange && (
          <button type="button" onClick={() => onOpenChange(false)}>
            Close dialog
          </button>
        )}
      </>
    ),
    Portal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Overlay: () => null,
    Content: ({ children, onCloseAutoFocus: _onCloseAutoFocus, ...props }: { children: React.ReactNode; onCloseAutoFocus?: unknown } & Record<string, unknown>) => (
      <div {...(props as object)}>{children}</div>
    ),
    Title: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    Description: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
    Close: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => (
      <button {...(props as object)}>{children}</button>
    ),
  }
  return {
    Dialog,
    IconCheck: () => <span />,
    IconDownload: () => <span />,
    IconFolder: () => <span />,
    IconLayers: () => <span />,
    IconShieldCheck: () => <span />,
    IconUpload: () => <span />,
    IconWallet: () => <span />,
    IconX: () => <span />,
    StudioHeading: ({ title, actions, children }: { title: string; actions?: React.ReactNode; children?: React.ReactNode }) => (
      <header>
        <h1>{title}</h1>
        {actions}
        {children}
      </header>
    ),
    PreviewPermission: ({ allowed, set }: { allowed: boolean; set: (value: boolean) => void }) => (
      <button type="button" onClick={() => set(!allowed)}>
        {allowed ? 'Preview allowed' : 'Preview denied'}
      </button>
    ),
    DeliveryStatus: ({ review }: { review: { id: string } }) => <span data-testid={'delivery-' + review.id} />,
    testnetTxUrl: (tx: string) => 'https://example.test/' + tx,
    testnetAccountUrl: (account: string) => 'https://example.test/' + account,
    formatUtcSeconds: mocks.formatUtcSeconds,
    unixSecondsToUtcInput: mocks.unixSecondsToUtcInput,
    utcInputToUnixSeconds: mocks.utcInputToUnixSeconds,
  }
})
vi.mock('./catalog/arrangement', () => ({
  applyPermission: mocks.applyPermission,
  renewMix: mocks.renewMix,
  editRights: mocks.editRights,
  requiredEdits: mocks.requiredEdits,
  resetEdit: mocks.resetEdit,
  licenseWindow: mocks.licenseWindow,
  listings: mocks.listings,
  preview: mocks.preview,
  publishRecording: mocks.publishRecording,
  purchaseMix: mocks.purchaseMix,
  collect: mocks.collect,
  history: mocks.history,
}))
vi.mock('./catalog/api', () => ({
  isPreviewOnly: mocks.isPreviewOnly,
  createReviewLink: mocks.createReviewLink,
  listProducerReviews: mocks.listProducerReviews,
  hex: mocks.hex,
  revokeReviewLink: mocks.revokeReviewLink,
}))
vi.mock('./catalog/brief', () => ({ readBriefFile: mocks.readBriefFile }))
vi.mock('./timeline/projects', () => ({ list: mocks.listProjects, original: mocks.original }))
vi.mock('./audio/arrange', () => ({
  channel: mocks.channel,
  duration: mocks.duration,
  pack: mocks.pack,
}))
vi.mock('./timeline/score', () => ({ matchesScore: mocks.matchesScore, exportCues: mocks.exportCues }))
vi.mock('./timeline/versionStatus', () => ({
  workingDifference: mocks.workingDifference,
  draftIdentity: mocks.draftIdentity,
  versionStatus: mocks.versionStatus,
}))
vi.mock('./timeline/Overview', () => ({ Overview: () => <div data-testid="overview" /> }))
vi.mock('./workspace/Activity', () => ({ Activity: () => <div data-testid="activity" /> }))
vi.mock('./orders/money', async (original) => ({
  ...await original<typeof import('./orders/money')>(),
  formatXlm: mocks.formatXlm, formatAssetAmount: mocks.formatXlm, totalStroops: mocks.totalStroops,
}))
vi.mock('./supervisor/Supervisor', () => ({ Supervisor: () => <div data-testid="supervisor" /> }))
vi.mock('./catalog/LicenseFace', () => ({ LicenseFace: () => <div data-testid="license-face" />, PayoutTotal: () => <div data-testid="payout-total" /> }))
vi.mock('./catalog/Permissions', () => ({
  RequestPermission: ({ expanded, applied, apply }: { expanded: boolean; applied: boolean; apply: (row: Record<string, unknown>) => void }) => (
    <div>
      <span data-testid="permission-flags">{String(expanded)}/{String(applied)}</span>
      <button type="button" onClick={() => apply(mocks.permission)}>Apply permission</button>
      <button type="button" onClick={() => apply(undefined as never)}>Clear permission</button>
    </div>
  ),
}))
vi.mock('./catalog/EditionPanel', () => ({
  EditionPanel: ({ master, current, restore, sign }: { master: { saved: { editionDigest: string } }; current: { saved: { editionDigest: string } }; restore: () => void; sign: (bytes: Uint8Array, format: string) => void }) => (
    <div data-testid="edition-panel">
      <span data-testid="edition-digests">{master.saved.editionDigest}/{current.saved.editionDigest}</span>
      <button type="button" onClick={restore}>Restore master</button>
      <button type="button" onClick={() => sign(new Uint8Array([9]), 'flac')}>Sign edition</button>
    </div>
  ),
}))
vi.mock('./catalog/LicenseScreen', () => ({
  LicenseScreen: ({ stage, busy, message, error, canPause, nextCheck, back, children }: {
    stage: string
    busy: boolean
    message?: string
    error?: string
    canPause?: boolean
    nextCheck?: number
    back: () => void
    children: React.ReactNode
  }) => (
    <section data-testid="license-screen" data-stage={stage} data-busy={String(busy)} data-pause={String(Boolean(canPause))} data-next={String(nextCheck ?? '')}>
      <button type="button" onClick={back}>License back</button>
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
      {children}
    </section>
  ),
  DeliveryProgress: ({ order, step, busy, resume }: { order: { txHash: string }; step: string; busy: boolean; resume: () => void }) => (
    <div data-testid="delivery-progress" data-step={step} data-busy={String(busy)}>
      <span>{order.txHash}</span>
      <button type="button" onClick={resume}>Resume delivery</button>
    </div>
  ),
}))
vi.mock('./catalog/MixLicense', () => ({
  Catalog: ({ rows, add, start, reload, selected, loading }: {
    rows: { id: string }[]
    add: (row: never) => void
    start?: (row: never) => void
    reload: () => void
    selected: unknown[]
    loading: boolean
  }) => (
    <div data-testid="catalog" data-rows={rows.map((r) => r.id).join(',')} data-loading={String(loading)}>
      <span data-testid="catalog-selected">{selected.length}</span>
      {rows.map((row) => (
        <div key={row.id}>
          <button type="button" onClick={() => add(row as never)}>Add {row.id}</button>
          {start && <button type="button" onClick={() => start(row as never)}>Start {row.id}</button>}
        </div>
      ))}
      <button type="button" onClick={reload}>Reload catalog</button>
    </div>
  ),
  MixRecovery: ({ account, orders, refresh }: { account: string; orders: unknown[]; refresh: () => Promise<void> }) => (
    <div data-testid="recovery" data-orders={orders.length}>
      <span>{account}</span>
      <button type="button" onClick={() => void refresh()}>Refresh recovery</button>
    </div>
  ),
  MixDownloads: ({ reference, label, files, link, publish, revoke }: {
    reference?: React.ReactNode
    label: string
    files: { saved: { editionDigest: string } }
    link?: { token?: string; id?: string }
    publish: (input: Record<string, unknown>) => void
    revoke: () => void
  }) => (
    <div data-testid="mix-downloads">
      <span data-testid="download-label">{label}</span>
      <span data-testid="download-digest">{files.saved.editionDigest}</span>
      {link && <span data-testid="handoff">{link.token ?? link.id}</span>}
      <button type="button" onClick={() => publish(mocks.reviewInput)}>Publish link</button>
      <button type="button" onClick={revoke}>Revoke access</button>
      {reference}
    </div>
  ),
  Orders: ({ orders, renew, check }: { orders: { txHash: string }[]; renew: (order: never) => void; check: (order: never) => void }) => (
    <div data-testid="orders" data-count={orders.length}>
      {orders.map((row) => (
        <div key={row.txHash}>
          <span>{row.txHash}</span>
          <button type="button" onClick={() => renew(row as never)}>Renew order</button>
          <button type="button" onClick={() => check(row as never)}>Check order</button>
        </div>
      ))}
    </div>
  ),
  PublishRecording: ({ stage, required, walletAccount, onStageChange, onConnectWallet, submit }: {
    stage: string
    required: number
    walletAccount?: string
    onStageChange?: (stage: string) => void
    onConnectWallet?: () => void
    submit: (form: HTMLFormElement, file: File) => void
  }) => (
    <form
      data-testid="publish-form"
      data-stage={stage}
      data-required={required}
      data-wallet={walletAccount ?? 'none'}
      onSubmit={(event) => {
        event.preventDefault()
        submit(event.currentTarget, new File(['wav'], 'master.wav', { type: 'audio/wav' }))
      }}
    >
      {mocks.rights.map((value, index) => (
        <input key={index} type="hidden" name="rights" value={value} />
      ))}
      <input type="hidden" name="artist" value="Artist" />
      <input type="hidden" name="price" value="10" />
      <input type="hidden" name="agreement" value="Agreement" />
      <input type="hidden" name="end" value="9999999999" />
      <input type="hidden" name="genre" value={mocks.publishFields.genre} />
      <input type="hidden" name="bpm" value={mocks.publishFields.bpm} />
      <input type="hidden" name="key" value={mocks.publishFields.key} />
      <button type="submit">Sign and publish</button>
      <button type="button" onClick={() => onStageChange?.('details')}>Publish details</button>
      <button type="button" onClick={() => onConnectWallet?.()}>Connect publisher</button>
    </form>
  ),
  RecordingRow: ({ row, price, count, children }: { row: { title: string }; price: string; count?: number; children?: React.ReactNode }) => (
    <div data-testid="recording-row">
      <span>{row.title}</span>
      <span data-testid="recording-price">{price}</span>
      <span data-testid="recording-count">{count ?? 0}</span>
      {children}
    </div>
  ),
}))
vi.mock('./wallet/WalletContext', () => ({
  useWallet: () => mocks.walletState ?? {
    wallet: {
      account: 'GUSER',
      walletId: 'session',
      walletName: 'Session',
      sign: vi.fn(),
      signMessage: vi.fn(),
    },
    setPickerOpen: mocks.setPickerOpen,
    refreshBalance: vi.fn(),
    busy: false,
    error: '',
  },
  CheckoutRecovery: () => <div data-testid="checkout-recovery" />,
}))
vi.mock('./Arrangement', () => ({
  default: (props: Record<string, unknown>) => {
    if (typeof props.market !== 'function') {
      return <div data-testid="arrangement-file">file mode {String(props.active)}</div>
    }
    const market = (props.market as (
      session: unknown,
      add: unknown,
      invalid: boolean,
      replace: unknown,
      update: unknown,
      project: unknown,
      draft: string,
      newProject: unknown,
      seek: unknown,
      picture: unknown,
    ) => Record<string, React.ReactNode>)(mocks.session, mocks.add, mocks.invalid, mocks.replace, mocks.update, mocks.project, mocks.draft, mocks.newProject, mocks.seek, mocks.picture)
    return (
      <div data-testid="arrangement">
        <div data-testid="market-screen">{market.screen}</div>
        <div data-testid="market-share">{market.share}</div>
        <div data-testid="market-browse">{market.browse}</div>
        <div data-testid="market-checkout">{market.checkout}</div>
        <div data-testid="market-actions">{market.actions}</div>
        {(mocks.session.sources as unknown[]).map((_, index) => (
          <div key={index} data-testid={'market-repair-' + index}>{(market.repair as unknown as (i: number) => React.ReactNode)(index)}</div>
        ))}
        <div data-testid="market-dialogs">{market.dialogs}</div>
        <button type="button" onClick={() => (market.review as unknown as () => void)()}>Market review</button>
        <span data-testid="market-offers">{(market.offers as unknown[]).length}</span>
        <span data-testid="market-panel">{String(market.panelOpen)}</span>
      </div>
    )
  },
}))

import LicensedMix from './LicensedMix'
import { clearManualReview, saveManualReview } from './supervisor/manualReview'

const locationStub = {
  href: 'http://localhost/#studio',
  origin: 'http://localhost',
  pathname: '/',
  search: '',
  protocol: 'http:',
  hash: '#studio',
  replace: vi.fn(),
}
const originalHashDescriptor = Object.getOwnPropertyDescriptor(locationStub, 'hash')!
Object.defineProperty(locationStub, 'hash', {
  get: () => originalHashDescriptor.value as string,
  set: (value: string) => {
    ;(locationStub as unknown as { _hash: string })._hash = value
    originalHashDescriptor.value = value
  },
  configurable: true,
})

function renderMix(overrides: { active?: boolean; publish?: boolean; browsing?: boolean; showOrders?: boolean } = {}) {
  return render(
    <LicensedMix
      active={overrides.active ?? true}
      publish={overrides.publish ?? false}
      browsing={overrides.browsing ?? false}
      {...(overrides.showOrders !== undefined ? { showOrders: overrides.showOrders } : {})}
      onProject={mocks.onProject}
      onSelection={mocks.onSelection}
    />,
  )
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.session = mocks.sessionFixture()
  mocks.project.id = 'project-1'
  mocks.project.name = 'My mix'
  mocks.project.ready = true
  mocks.project.licensing = { client: 'Client', campaign: 'Camp', ids: { campaignId: 'camp', recipientId: 'rec' } }
  mocks.project.setLicensing = vi.fn((next: Record<string, unknown>) => {
    mocks.project.licensing = next
  })
  mocks.invalid = false
  mocks.picture = undefined
  mocks.walletState = {
    wallet: { account: 'GUSER', walletId: 'session', walletName: 'Session', sign: vi.fn(), signMessage: vi.fn() },
    setPickerOpen: mocks.setPickerOpen,
    refreshBalance: vi.fn(),
    busy: false,
    error: '',
  }
  mocks.delivery = mocks.deliveryFactory()
  mocks.permission = {
    stemId: 'listing-1',
    buyer: 'GUSER',
    campaignId: 'camp',
    recipientId: 'rec',
    label: 'Client / Camp',
    response: { price: '500000', grant: {}, signature: 'sig' },
  }
  mocks.rights = ['1', '2']
  mocks.publishFields = { genre: 'Rock', bpm: '120', key: 'C' }
  mocks.reviewInput = { projectTitle: 'My mix', campaignLabel: 'Camp', versions: [{ label: 'Draft' }] }
  mocks.applyPermission.mockImplementation((row: unknown) => row)
  mocks.editRights = [[1, 'Trim'], [2, 'Fade'], [4, 'Layering'], [8, 'Offset'], [16, 'Duck'], [64, 'Other']]
  mocks.requiredEdits.mockReturnValue(0)
  mocks.resetEdit.mockImplementation((s: unknown) => s)
  mocks.licenseWindow.mockReturnValue({ validFrom: '0', validUntil: '9999999999' })
  mocks.listings.mockResolvedValue([mocks.listing1, mocks.listing2])
  mocks.preview.mockImplementation(async (row: Record<string, unknown>) => ({
    id: 'preview-' + String(row.id),
    name: String(row.title),
    frames: 48000,
    pcm: new Int16Array(8),
    channels: 1,
    listing: row,
  }))
  mocks.publishRecording.mockResolvedValue(undefined)
  mocks.purchaseMix.mockImplementation(async () => mocks.order())
  mocks.collect.mockImplementation(async (...args: unknown[]) => {
    const progress = args[2] as (message: string, step: string, deadline?: number) => void
    progress('Preparing', 'originals', Date.now() + 1000)
    return mocks.delivery
  })
  mocks.history.mockResolvedValue([mocks.order()])
  mocks.isPreviewOnly.mockReturnValue(false)
  mocks.createReviewLink.mockResolvedValue({ id: 'link-1', token: 'tok1' })
  mocks.listProducerReviews.mockResolvedValue([])
  mocks.hex.mockReturnValue('abcd')
  mocks.revokeReviewLink.mockResolvedValue(undefined)
  mocks.readBriefFile.mockResolvedValue({ label: 'Imported Brief', campaignId: 'camp', recipientId: 'rec', useAt: '100' })
  mocks.listProjects.mockResolvedValue([])
  mocks.original.mockReturnValue(new File(['wav'], 'take.wav', { type: 'audio/wav' }))
  mocks.pack.mockReturnValue({ recipe: new Uint8Array([1, 2]) })
  mocks.duration.mockReturnValue(48000)
  mocks.channel.mockReturnValue({ label: 'New track', gain: 100, pan: 0, mute: false })
  mocks.matchesScore.mockReturnValue(false)
  mocks.workingDifference.mockReturnValue('Matches')
  mocks.draftIdentity.mockReturnValue('draft-id')
  mocks.versionStatus.mockReturnValue('status')
  mocks.formatXlm.mockImplementation((value: string) => (value === '1000000' ? '0.1' : value === '0' ? '0' : String(value)))
  mocks.totalStroops.mockImplementation((prices: string[]) => prices.reduce((sum, price) => sum + BigInt(price === '0' ? 0 : price), 0n))
  mocks.formatUtcSeconds.mockImplementation((value: unknown) => 'UTC:' + String(value))
  mocks.unixSecondsToUtcInput.mockImplementation((value: unknown) => 'input-' + String(value))
  mocks.utcInputToUnixSeconds.mockImplementation((value: string) => 'unix-' + value)
  mocks.add.mockResolvedValue(undefined)
  mocks.replace.mockReturnValue(undefined)
  mocks.update.mockReturnValue(undefined)
  mocks.newProject.mockResolvedValue(undefined)
  mocks.renewMix.mockResolvedValue(mocks.sessionFixture())
  locationStub.protocol = 'http:'
  locationStub.hash = '#studio'
  locationStub.replace.mockClear()
  vi.stubGlobal('location', locationStub)
  vi.spyOn(window.history, 'replaceState').mockImplementation(() => {})
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callback(0)
    return 1
  })
  const confirmDescriptor = Object.getOwnPropertyDescriptor(window, 'fetch')
  if (!confirmDescriptor || !confirmDescriptor.configurable) {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('wav')))
  } else {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('wav')))
  }
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function openReview() {
  fireEvent.click(screen.getByTestId('market-checkout').querySelector('button')!)
  return screen.getByTestId('license-screen')
}

function reviewText() {
  const screenNode = screen.queryByTestId('license-screen')
  return screenNode?.textContent ?? ''
}

describe('LicensedMix', () => {
  it('starts a separate mix with only the requested preview when a Supervisor handoff conflicts with the open mix', async () => {
    const row = mocks.listing2
    saveManualReview({
      procurementId: 'review-2', reason: 'over_per_order_cap', message: 'Review the license',
      stemId: row.title, payee: row.grant.payee, asset: row.grant.nativeSac,
      amountUnits: row.grant.minPrice, assetSymbol: 'XLM', savedAt: new Date().toISOString(),
    })
    try {
      locationStub.hash = '#studio?procurement=review-2'
      renderMix()
      const start = await screen.findByText('Start a separate mix')
      expect(mocks.newProject).not.toHaveBeenCalled()
      fireEvent.click(start)
      await waitFor(() => expect(mocks.newProject).toHaveBeenCalledWith(expect.objectContaining({
        sources: [expect.objectContaining({ listing: row })],
        clips: [{ source: 0, track: 0, from: 0, to: row.frames, start: 0 }],
        tracks: [expect.objectContaining({ mute: false })],
      }), row.title))
      expect(mocks.replace).not.toHaveBeenCalled()
    } finally {
      clearManualReview()
    }
  })

  it('opens review, toggles permissions, purchases, delivers, signs editions and shares review links', async () => {
    mocks.picture = { file: new File(['video'], 'ref.mp4', { type: 'video/mp4' }), url: 'blob:ref', frames: 48000, markers: [] }
    mocks.matchesScore.mockReturnValue(true)
    const { container } = renderMix()
    await waitFor(() => expect(mocks.history).toHaveBeenCalledWith('GUSER'))
    expect(screen.getByTestId('market-actions').textContent).toContain('Matches · Open purchase')
    expect(screen.getByTestId('market-checkout').textContent).toContain('Review licenses')

    // Request permission from repair, then apply a permission offer.
    fireEvent.click(screen.getByText('Request permission'))
    await waitFor(() => expect(reviewText()).toContain('Campaign brief'))
    expect(mocks.setLicensing).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByText('Apply permission'))
    })
    await waitFor(() => expect(screen.getByTestId('market-offers').textContent).toBe('1'))
    expect(mocks.totalStroops).toHaveBeenCalled()
    expect(screen.getAllByTestId('permission-flags').some((node) => node.textContent?.includes('true'))).toBeDefined()
    await act(async () => {
      fireEvent.click(screen.getByText('Clear permission'))
    })
    await waitFor(() => expect(screen.getByTestId('market-offers').textContent).toBe('0'))

    // Use the license start and intended-use controls before adding a brief.
    const useInput = screen.getByLabelText('Intended use (UTC)')
    fireEvent.change(useInput, { target: { value: '2030-01-01T00:00' } })
    expect(mocks.utcInputToUnixSeconds).toHaveBeenCalledWith('2030-01-01T00:00')
    expect(mocks.project.setLicensing).toHaveBeenCalledWith(expect.objectContaining({ useAt: expect.stringContaining('unix-') }))
    mocks.project.licensing = { ...mocks.project.licensing, useAt: '1234' }
    // Re-render via a state trigger, then clear the intended use time.
    await act(async () => {
      fireEvent.click(screen.getByText('Apply permission'))
    })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use license start' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Use license start' }))
    expect(mocks.project.setLicensing).toHaveBeenCalledWith(expect.objectContaining({ useAt: undefined }))

    // Import a brief, then remove it.
    const briefInput = container.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement
    await act(async () => {
      fireEvent.change(briefInput, { target: { files: [new File(['{}'], 'brief.json')] } })
    })
    await waitFor(() => expect(mocks.readBriefFile).toHaveBeenCalled())
    expect(mocks.project.setLicensing).toHaveBeenCalledWith(expect.objectContaining({ brief: expect.objectContaining({ label: 'Imported Brief' }) }))
    await waitFor(() => expect(screen.getByText(/Imported Brief/)).toBeTruthy())
    fireEvent.click(screen.getByText('Remove brief'))
    expect(mocks.project.setLicensing).toHaveBeenCalledWith(expect.objectContaining({ brief: undefined }))

    // Password recovery input.
    const passwordInput = screen.getByPlaceholderText('At least 8 characters')
    fireEvent.change(passwordInput, { target: { value: 'short' } })
    expect((screen.getByText(/License mix for/).closest('button') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(passwordInput, { target: { value: 'long-passphrase' } })
    fireEvent.click(screen.getByRole('checkbox'))
    await waitFor(() => expect((screen.getByText(/License mix for/).closest('button') as HTMLButtonElement).disabled).toBe(false))

    // Purchase, delivery export, edition signing and restore.
    await act(async () => {
      fireEvent.click(screen.getByText(/License mix for/))
    })
    await waitFor(() => expect(screen.getByTestId('mix-downloads')).toBeTruthy())
    expect(mocks.purchaseMix).toHaveBeenCalledWith(
      mocks.session,
      expect.objectContaining({ account: 'GUSER' }),
      expect.objectContaining({ client: 'Client', campaign: 'Camp' }),
      'project-1',
      'long-passphrase',
      expect.any(Array),
    )
    expect(mocks.collect).toHaveBeenCalled()
    expect(screen.getByTestId('download-label').textContent).toBe('Camp Brief')
    expect(screen.getByTestId('edition-digests').textContent).toBe('ed1/ed1')
    expect(screen.getByText('Save reference video')).toBeTruthy()
    fireEvent.click(screen.getByText('Export cue sheet'))
    expect(mocks.exportCues).toHaveBeenCalledWith(mocks.session, mocks.picture, 'My mix', expect.objectContaining({ editionDigest: 'ed1' }))

    await act(async () => {
      fireEvent.click(screen.getByText('Sign edition'))
    })
    await waitFor(() => expect(screen.getByTestId('edition-digests').textContent).toBe('ed1/ed2'))
    expect(mocks.delivery.signCut).toHaveBeenCalledWith(new Uint8Array([9]), 'flac', expect.objectContaining({ account: 'GUSER' }))
    fireEvent.click(screen.getByText('Restore master'))
    await waitFor(() => expect(screen.getByTestId('edition-digests').textContent).toBe('ed1/ed1'))

    // Publish and revoke a client review link.
    await act(async () => {
      fireEvent.click(screen.getByText('Publish link'))
    })
    await waitFor(() => expect(screen.getByTestId('handoff').textContent).toBe('tok1'))
    expect(mocks.createReviewLink).toHaveBeenCalledWith(
      expect.objectContaining({ account: 'GUSER' }),
      expect.objectContaining({
        versions: [expect.objectContaining({ sourceProject: 'project-1' })],
      }),
    )
    await act(async () => {
      fireEvent.click(screen.getByText('Revoke access'))
    })
    await waitFor(() => expect(screen.queryByTestId('handoff')).toBeNull())
    expect(mocks.revokeReviewLink).toHaveBeenCalledWith(expect.objectContaining({ account: 'GUSER' }), 'link-1')

    // License screen back closes review and resets hash when requested.
    locationStub.hash = '#studio?orders=tx1'
    fireEvent.click(screen.getByText('License back'))
    await waitFor(() => expect(screen.queryByTestId('license-screen')).toBeNull())
  })

  it('browses, repairs and replaces recordings, shares drafts and handles orders/activity', async () => {
    // Share panel flow with draft upload and version lookup.
    mocks.listProjects.mockResolvedValue([
      { id: 'project-1', parent: '', sourceVersion: 'version-1' },
      { id: 'version-1', parent: 'project-1' },
      { id: 'version-other', parent: 'project-1' },
    ])
    renderMix()
    await waitFor(() => expect(mocks.history).toHaveBeenCalled())

    fireEvent.click(screen.getByTestId('market-share').querySelector('button')!)
    await waitFor(() => expect(screen.getByText('Create private link')).toBeTruthy())
    fireEvent.click(screen.getByText('Preview denied'))
    await act(async () => {
      fireEvent.click(screen.getByText('Create private link'))
    })
    await waitFor(() => expect(screen.getByDisplayValue('http://localhost/#review/tok1')).toBeTruthy())
    expect(mocks.createReviewLink).toHaveBeenCalledWith(
      expect.objectContaining({ account: 'GUSER' }),
      expect.objectContaining({ previewAllowed: true, versions: [expect.objectContaining({ sourceVersion: 'version-1', recipeHex: 'abcd' })] }),
    )
    const linkInput = screen.getByDisplayValue('http://localhost/#review/tok1') as HTMLInputElement
    linkInput.select = vi.fn()
    fireEvent.focus(linkInput)
    expect(linkInput.select).toHaveBeenCalled()

    // Activity panel auto-loads reviews on open and revokes a matching link.
    mocks.listProducerReviews.mockResolvedValue([
      { id: 'link-1', projectTitle: 'Review Mix', revoked: false, expiresAt: 1700000000000, lastExpiredAccess: 1699999999000, versions: [{ sourceProject: 'project-1' }] },
      { id: 'revoked-1', projectTitle: 'Old Mix', revoked: true, expiresAt: 1, versions: [] },
    ])
    const reviewsBeforeOpen = mocks.listProducerReviews.mock.calls.length
    fireEvent.click(screen.getByText('Review inbox'))
    await waitFor(() => expect(screen.getByTestId('market-panel').textContent).toBe('true'))
    await waitFor(() => expect(mocks.listProducerReviews).toHaveBeenCalledTimes(reviewsBeforeOpen + 1))
    await waitFor(() => expect(screen.getByText(/Review Mix/)).toBeTruthy())
    expect(screen.getByText('Last expired access · ' + new Date(1699999999000).toLocaleString())).toBeTruthy()
    expect(screen.getByTestId('delivery-link-1')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByText('Refresh review activity'))
    })
    await waitFor(() => expect(mocks.listProducerReviews).toHaveBeenCalledTimes(reviewsBeforeOpen + 2))
    await act(async () => {
      fireEvent.click(screen.getByText('Revoke link'))
    })
    await waitFor(() => expect(mocks.revokeReviewLink).toHaveBeenCalledWith(expect.objectContaining({ account: 'GUSER' }), 'link-1'))
    expect(screen.queryByText('Revoke link')).toBeNull()

    // Empty and failed review inbox states.
    fireEvent.click(screen.getByText('Close dialog'))
    mocks.listProducerReviews.mockResolvedValueOnce([])
    fireEvent.click(screen.getByRole('button', { name: 'Review inbox' }))
    await waitFor(() => expect(screen.getByText('No review links for this wallet yet.')).toBeTruthy())
    fireEvent.click(screen.getByText('Close dialog'))
    mocks.listProducerReviews.mockRejectedValueOnce(new Error('Wallet authorization failed.'))
    fireEvent.click(screen.getByRole('button', { name: 'Review inbox' }))
    await waitFor(() => expect(screen.getByText('Wallet authorization failed.')).toBeTruthy())
    expect(screen.queryByText('No review links for this wallet yet.')).toBeNull()

    // Orders panel with recovery and renewal/check actions.
    fireEvent.click(screen.getByText(/Orders ·/))
    await waitFor(() => expect(screen.getByTestId('orders').getAttribute('data-count')).toBe('1'))
    const beforeRecovery = mocks.history.mock.calls.length
    await act(async () => {
      fireEvent.click(screen.getByText('Refresh recovery'))
    })
    await waitFor(() => expect(mocks.history.mock.calls.length).toBe(beforeRecovery + 1))
    await act(async () => {
      fireEvent.click(screen.getByText('Check order'))
    })
    await waitFor(() => expect(screen.getByTestId('mix-downloads')).toBeTruthy())
    fireEvent.click(screen.getByText(/Orders ·/))
    await waitFor(() => expect(screen.getByTestId('orders')).toBeTruthy())
    const beforeRenew = mocks.renewMix.mock.calls.length
    await act(async () => {
      fireEvent.click(screen.getByText('Renew order'))
    })
    await waitFor(() => expect(mocks.renewMix.mock.calls.length).toBe(beforeRenew + 1))
    await waitFor(() => expect(mocks.newProject).toHaveBeenCalledWith(expect.any(Object), 'Camp Brief · New campaign'))

    // Browse catalog, add previews, start new project, replace target.
    cleanup()
    locationStub.hash = '#studio'
    mocks.session = mocks.sessionFixture([
      ...mocks.session.sources,
      { id: 'take-2', name: 'Local', frames: 48000, pcm: new Int16Array(8), channels: 1 },
    ], [...mocks.session.clips, { source: 1, track: 0, from: 0, to: 48000, start: 48000 }])
    mocks.requiredEdits.mockImplementation((...args: unknown[]) => (args[1] === 0 ? 1 : 0))
    const localListing = mocks.listing1 as unknown as { grant: { allowedFlags: number } }
    localListing.grant = { ...localListing.grant, allowedFlags: 0 }
    renderMix({ browsing: true })
    await waitFor(() => expect(screen.getByTestId('catalog')).toBeTruthy())
    expect(screen.getByTestId('catalog').getAttribute('data-rows')).toBe('listing-1,listing-2')
    expect(screen.getByTestId('market-repair-0').textContent).toContain('Restricted edits')
    fireEvent.click(screen.getByText('Reset Trim'))
    expect(mocks.resetEdit).toHaveBeenCalled()
    expect(mocks.update).toHaveBeenCalled()
    expect(screen.getByTestId('market-repair-1').textContent).toContain('Private draft only')
    await act(async () => {
      fireEvent.click(screen.getByText('Add listing-1'))
    })
    await waitFor(() => expect(mocks.preview).toHaveBeenCalled())
    expect(mocks.add).toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(screen.getByText('Start listing-2'))
    })
    await waitFor(() => expect(mocks.newProject).toHaveBeenCalledWith(expect.objectContaining({ sources: [expect.objectContaining({ id: 'preview-listing-2' })] }), 'Stem listing-2'))
    expect(locationStub.replace).toHaveBeenCalledWith('#studio')
    fireEvent.click(screen.getByText('Register as mine'))
    expect(locationStub.hash).toBe('#publish')
    expect(mocks.original).toHaveBeenCalled()
  })

  it('publishes recordings, navigates stages, and handles publish errors', async () => {
    mocks.requiredEdits.mockReturnValue(4)
    mocks.session = mocks.sessionFixture([
      ...mocks.session.sources,
      { id: 'take-private', name: 'Private', frames: 48000, pcm: new Int16Array(8), channels: 1 },
    ], [...mocks.session.clips, { source: 1, track: 0, from: 0, to: 48000, start: 48000 }])
    renderMix({ publish: true })
    await waitFor(() => expect(screen.getByTestId('publish-form')).toBeTruthy())
    expect(screen.getByText('Publish a recording')).toBeTruthy()
    fireEvent.click(screen.getByText('Register as mine'))
    await waitFor(() => expect(screen.getByTestId('publish-form').getAttribute('data-required')).toBe('4'))
    fireEvent.click(screen.getByText('Publish details'))
    await waitFor(() => expect(screen.getByText('Release details & pricing')).toBeTruthy())
    fireEvent.click(screen.getByText('Audio'))
    await waitFor(() => expect(screen.getByText('Publish a recording')).toBeTruthy())

    // Missing edit rights blocks publishing.
    mocks.rights = ['1']
    await act(async () => {
      fireEvent.click(screen.getByText('Sign and publish'))
    })
    await screen.findByText(/arrangement uses edits outside the proposed grant/)
    expect(mocks.publishRecording).not.toHaveBeenCalled()

    // Successful publish shows listed state and catalog actions.
    mocks.rights = ['1', '4']
    fireEvent.click(screen.getByText('Publish details'))
    await waitFor(() => expect(screen.getByTestId('publish-form').getAttribute('data-stage')).toBe('details'))
    await act(async () => {
      fireEvent.click(screen.getByText('Sign and publish'))
    })
    await waitFor(() => expect(screen.getByText('Recording listed')).toBeTruthy())
    expect(mocks.publishRecording).toHaveBeenCalledWith(
      expect.any(File),
      expect.objectContaining({ account: 'GUSER' }),
      'Artist',
      '10',
      'Agreement',
      '9999999999',
      7,
      { genre: 'Rock', bpm: 120, musicalKey: 'C' },
      { assetSymbol: 'XLM' },
      undefined,
    )
    expect(screen.getByText('Your signed recording is listed.')).toBeTruthy()
    expect(screen.getByTestId('catalog')).toBeTruthy()
    await act(async () => {
      fireEvent.click(screen.getByText('Reload catalog'))
    })
    await waitFor(() => expect(mocks.listings.mock.calls.length).toBeGreaterThan(0))
    await act(async () => {
      fireEvent.click(screen.getByText('Publish another'))
    })
    await waitFor(() => expect(screen.getByTestId('publish-form')).toBeTruthy())
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(locationStub.replace).toHaveBeenCalledWith('#studio'))
  })

  it('shows blockers, date errors, brief controls, pending orders and connection prompts', async () => {
    // Missing client/campaign: confirmation disabled.
    mocks.project.licensing = { client: '', campaign: '' }
    mocks.walletState = { wallet: null, setPickerOpen: mocks.setPickerOpen, busy: false, error: '' }
    const { unmount } = renderMix()
    openReview()
    expect(reviewText()).toContain('Enter a client and campaign or import a brief to enable confirmation.')
    expect((screen.getByRole('checkbox') as HTMLInputElement).disabled).toBe(true)
    fireEvent.click(screen.getByText('Connect to request permission'))
    expect(mocks.setPickerOpen).toHaveBeenCalledWith(true)
    unmount()

    // Preview-only listing blocks distribution.
    mocks.isPreviewOnly.mockReturnValue(true)
    const previewRender = renderMix()
    openReview()
    expect(reviewText()).toContain('needs approval for distribution and source handoff')
    previewRender.unmount()
    mocks.isPreviewOnly.mockReturnValue(false)

    // Invalid clip times block licensing.
    mocks.invalid = true
    const invalidRender = renderMix()
    openReview()
    expect(reviewText()).toContain('Check your clip times before licensing.')
    invalidRender.unmount()
    mocks.invalid = false

    // Zero total requires a paid recording.
    mocks.totalStroops.mockReturnValue(0n)
    const zeroRender = renderMix()
    openReview()
    expect(reviewText()).toContain('Include a paid recording from another wallet.')
    zeroRender.unmount()
    mocks.totalStroops.mockImplementation((prices: string[]) => prices.reduce((sum, price) => sum + BigInt(price === '0' ? 0 : price), 0n))

    // Future permission start blocks payment.
    mocks.listing1.grant.allowedFlags = 1024
    mocks.listing1.grant.validFrom = '99999999999'
    const futureRender = renderMix()
    openReview()
    expect(reviewText()).toContain('Wait until the signed permission starts before paying.')
    futureRender.unmount()
    mocks.listing1.grant.allowedFlags = 895
    mocks.listing1.grant.validFrom = '0'

    // Local files without terms block licensing.
    mocks.session = mocks.sessionFixture([
      ...mocks.session.sources,
      { id: 'take-2', name: 'Local', frames: 48000, pcm: new Int16Array(8), channels: 1 },
    ], [...mocks.session.clips, { source: 1, track: 0, from: 0, to: 48000, start: 48000 }])
    const localRender = renderMix()
    openReview()
    expect(reviewText()).toContain('Remove local files or select each local clip')
    localRender.unmount()
    mocks.session = mocks.sessionFixture()

    // License windows that do not overlap and date errors with/without a brief.
    mocks.licenseWindow.mockReturnValue({ validFrom: '200', validUntil: '100' })
    const overlapRender = renderMix()
    openReview()
    expect(reviewText()).toContain('These licenses no longer overlap.')
    overlapRender.unmount()

    mocks.licenseWindow.mockReturnValue({ validFrom: '100', validUntil: '200' })
    mocks.project.licensing = { client: 'Client', campaign: 'Camp', ids: { campaignId: 'camp', recipientId: 'rec' }, useAt: '250' }
    mocks.listing1.grant.validFrom = '150'
    mocks.listing1.grant.validUntil = '200'
    const dateRender = renderMix()
    openReview()
    expect(reviewText()).toContain('Intended use outside the license period')
    expect(reviewText()).toContain('Not covered by Stem listing-1.')
    const useInput = screen.getByLabelText('Intended use (UTC)')
    fireEvent.change(useInput, { target: { value: '' } })
    expect(mocks.utcInputToUnixSeconds).not.toHaveBeenCalledWith('')
    fireEvent.click(screen.getByRole('button', { name: 'Use license start' }))
    dateRender.unmount()
    mocks.listing1.grant.validFrom = '0'
    mocks.listing1.grant.validUntil = '9999999999'

    mocks.project.licensing = {
      client: 'Client',
      campaign: 'Camp',
      ids: { campaignId: 'camp', recipientId: 'rec' },
      brief: { label: 'Old Brief', campaignId: 'camp', recipientId: 'rec', useAt: '50' },
    }
    const briefRender = renderMix()
    openReview()
    expect(reviewText()).toContain('Brief date outside the license period')
    expect(reviewText()).toContain('Old Brief · Intended use')
    expect(screen.getAllByText(/Campaign ID/).length).toBeGreaterThan(0)
    const fileInput = briefRender.container.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [new File(['{}'], 'brief.json')] } })
    })
    await waitFor(() => expect(mocks.readBriefFile).toHaveBeenCalled())
    fireEvent.click(screen.getByText('Remove brief'))
    expect(mocks.project.setLicensing).toHaveBeenCalledWith(expect.objectContaining({ brief: undefined }))
    briefRender.unmount()

    // Pending order shows the pending button and opens orders.
    mocks.project.licensing = { client: 'Client', campaign: 'Camp', ids: { campaignId: 'camp', recipientId: 'rec' } }
    mocks.walletState = {
      wallet: { account: 'GUSER', walletId: 'session', walletName: 'Session', sign: vi.fn(), signMessage: vi.fn() },
      setPickerOpen: mocks.setPickerOpen,
      busy: false,
      error: '',
    }
    mocks.history.mockResolvedValue([{ ...mocks.order(), state: 'pending' }] as never)
    const pendingRender = renderMix()
    await waitFor(() => expect(screen.getByTestId('market-actions').textContent).toContain('Pending order · 1'))
    openReview()
    fireEvent.click(screen.getByText('Check pending order'))
    await waitFor(() => expect(screen.getByTestId('orders')).toBeTruthy())
    pendingRender.unmount()

    // No wallet shows connect buttons and wallet error is displayed.
    mocks.walletState = { wallet: null, setPickerOpen: mocks.setPickerOpen, busy: false, error: 'Wallet offline' }
    mocks.history.mockResolvedValue([])
    mocks.history.mockClear()
    const noWalletRender = renderMix()
    await waitFor(() => expect(mocks.history).not.toHaveBeenCalled())
    fireEvent.click(screen.getByTestId('market-checkout').querySelector('button')!)
    expect(reviewText()).toContain('Wallet offline')
    fireEvent.click(screen.getByText('Connect wallet'))
    expect(mocks.setPickerOpen).toHaveBeenCalledWith(true)
    noWalletRender.unmount()

    // File protocol falls back to Arrangement without market.
    locationStub.protocol = 'file:'
    renderMix()
    expect(screen.getByTestId('arrangement-file').textContent).toContain('file mode true')
  })

  it('handles preparing progress, aborts, export errors, renew query params and share errors', async () => {
    // Preparing screen and back/pause abort.
    const deferred = (() => {
      let resolve!: (value: unknown) => void
      const promise = new Promise((res) => {
        resolve = res
      })
      return { promise, resolve }
    })()
    mocks.collect.mockReturnValueOnce(deferred.promise as never)
    locationStub.hash = '#studio?orders=tx1'
    const { unmount } = renderMix()
    await waitFor(() => expect(screen.getByText('Matches · Open purchase')).toBeTruthy())
    await act(async () => {
      fireEvent.click(screen.getByText('Matches · Open purchase'))
    })
    await waitFor(() => expect(screen.getByTestId('delivery-progress')).toBeTruthy())
    expect(screen.getByTestId('license-screen').getAttribute('data-pause')).toBe('true')
    fireEvent.click(screen.getByText('License back'))
    await waitFor(() => expect(screen.queryByTestId('delivery-progress')).toBeNull())
    expect(locationStub.replace).toHaveBeenCalledWith('#studio')
    unmount()

    // Export error surfaces from collect.
    cleanup()
    locationStub.hash = '#studio'
    mocks.collect.mockRejectedValueOnce(new Error('collect failed'))
    mocks.history.mockResolvedValue([mocks.order()])
    const errorRender = renderMix()
    await waitFor(() => expect(screen.getByText('Matches · Open purchase')).toBeTruthy())
    await act(async () => {
      fireEvent.click(screen.getByText('Matches · Open purchase'))
    })
    await screen.findByText('collect failed')
    errorRender.unmount()

    // Renew query param auto-starts renewal; errors restore orders hash.
    cleanup()
    locationStub.hash = '#studio?renew=1&orders=tx1'
    mocks.renewMix.mockRejectedValueOnce(new Error('renew failed'))
    renderMix()
    await waitFor(() => expect(mocks.renewMix).toHaveBeenCalled())
    await waitFor(() => expect((window.history.replaceState as unknown as ReturnType<typeof vi.fn>).mock.calls.some((call) => call[1] === '' && call[2] === '#studio?orders=tx1')).toBe(true))
    cleanup()

    // Successful renewal clears the renew hash.
    locationStub.hash = '#studio?orders=tx1&renew=1'
    mocks.renewMix.mockResolvedValueOnce(mocks.sessionFixture())
    renderMix()
    await waitFor(() => expect(mocks.newProject).toHaveBeenCalled())
    expect(locationStub.replace).toHaveBeenCalledWith('#studio')
    cleanup()

    // Publish failure and non-Error publish failure.
    locationStub.hash = '#studio'
    mocks.publishRecording.mockRejectedValueOnce(new Error('publish failed'))
    const publishRender = renderMix({ publish: true })
    await waitFor(() => expect(screen.getByTestId('publish-form')).toBeTruthy())
    await act(async () => {
      fireEvent.click(screen.getByText('Sign and publish'))
    })
    await screen.findByText('publish failed')
    mocks.publishRecording.mockRejectedValueOnce('plain')
    await act(async () => {
      fireEvent.click(screen.getByText('Sign and publish'))
    })
    await screen.findByText('Unable to verify this request. Check permissions and the order.')
    publishRender.unmount()

    // Share errors and no-wallet share panel.
    cleanup()
    mocks.walletState = { wallet: null, setPickerOpen: mocks.setPickerOpen, busy: false, error: '' }
    const noWalletRender = renderMix()
    await act(async () => {
      fireEvent.click(screen.getByTestId('market-share').querySelector('button')!)
    })
    await waitFor(() => expect(screen.getByText('Connect wallet')).toBeTruthy())
    fireEvent.click(screen.getByText('Connect wallet'))
    expect(mocks.setPickerOpen).toHaveBeenCalledWith(true)
    noWalletRender.unmount()
  })

  it('sorts requested orders, reports load failures, opens review and connects a publisher', async () => {
    const first = mocks.order()
    const second = { ...mocks.order(), txHash: 'tx2', created: 200 }
    mocks.history.mockResolvedValue([first, second])
    locationStub.hash = '#studio?orders=tx2'
    renderMix()
    await waitFor(() => expect(mocks.history).toHaveBeenCalledWith('GUSER'))
    fireEvent.click(screen.getByText('Market review'))
    await waitFor(() => expect(screen.getByTestId('license-screen')).toBeTruthy())
    cleanup()

    locationStub.hash = '#studio'
    mocks.history.mockRejectedValueOnce(new Error('broken'))
    renderMix()
    await screen.findByText('Cannot open local orders.')
    cleanup()

    mocks.history.mockResolvedValue([first])
    mocks.walletState = { wallet: null, setPickerOpen: mocks.setPickerOpen, busy: false, error: '' }
    renderMix({ publish: true })
    await waitFor(() => expect(screen.getByTestId('publish-form')).toBeTruthy())
    fireEvent.click(screen.getByText('Connect publisher'))
    expect(mocks.setPickerOpen).toHaveBeenCalledWith(true)
  })

  it('opens Studio orders dialog directly for the #orders route and returns to #studio on close', async () => {
    mocks.history.mockResolvedValue([mocks.order()])
    locationStub.hash = '#orders'
    renderMix({ showOrders: true })
    await waitFor(() => expect(screen.getByText('Studio orders')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Close dialog' }))
    expect(locationStub.replace).toHaveBeenCalledWith('#studio')
  })

  it('auto-opens delivery once for ?orders=<tx>&open=1 without a second click and skips failed orders', async () => {
    const readyOrder = { ...mocks.order(), txHash: 'tx-ready', state: 'settled' as const, proof: new Uint8Array([1]) }
    const failedOrder = { ...mocks.order(), txHash: 'tx-failed', state: 'failed' as const }
    mocks.history.mockResolvedValue([readyOrder, failedOrder] as never)
    const deferred = (() => {
      let resolve!: (value: unknown) => void
      const promise = new Promise((res) => {
        resolve = res
      })
      return { promise, resolve }
    })()
    mocks.collect.mockReturnValueOnce(deferred.promise as never)
    locationStub.hash = '#studio?orders=tx-ready&open=1'
    renderMix()
    await waitFor(() => expect(mocks.collect).toHaveBeenCalledTimes(1))
    expect(mocks.collect).toHaveBeenCalledWith(readyOrder, expect.anything(), expect.any(Function), expect.any(AbortSignal), expect.any(Function))
    expect(screen.getByTestId('delivery-progress')).toBeTruthy()
    expect((window.history.replaceState as unknown as ReturnType<typeof vi.fn>).mock.calls.some((call) => call[1] === '' && call[2] === '#studio?orders=tx-ready')).toBe(true)
    deferred.resolve(mocks.delivery)
    await waitFor(() => expect(screen.getByTestId('mix-downloads')).toBeTruthy())
    cleanup()

    mocks.collect.mockClear()
    locationStub.hash = '#studio?orders=tx-failed&open=1'
    renderMix()
    await waitFor(() => expect(screen.getByTestId('orders')).toBeTruthy())
    expect(mocks.collect).not.toHaveBeenCalled()
  })
})
