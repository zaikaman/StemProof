// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  accounts: [] as Array<Record<string, unknown>>,
  history: vi.fn(),
  list: vi.fn(),
  fresh: vi.fn(),
  projectWriter: vi.fn(),
  listProducerReviews: vi.fn(),
  download: vi.fn(),
  readBriefFile: vi.fn(),
  newBriefIds: vi.fn(),
  validateBrief: vi.fn(),
  duration: vi.fn(),
  toBase64: vi.fn(),
  plans: [] as Array<Record<string, unknown>>,
  downloads: [] as Array<Record<string, unknown>>,
  addPlan: vi.fn(),
  putPlan: vi.fn(),
  getPlan: vi.fn(),
  setPickerOpen: vi.fn(),
  wallet: { account: 'me' } as { account: string } | undefined,
}))

vi.mock('../wallet/WalletContext', () => ({
  useWallet: () => ({ wallet: mocks.wallet, setPickerOpen: mocks.setPickerOpen }),
}))
vi.mock('../catalog/api', () => ({
  download: mocks.download,
  enc: (data: unknown) => JSON.stringify(data),
  listProducerReviews: mocks.listProducerReviews,
}))
vi.mock('../catalog/mixRecovery', () => ({ history: mocks.history }))
vi.mock('../catalog/brief', () => ({
  newBriefIds: mocks.newBriefIds,
  readBriefFile: mocks.readBriefFile,
  validateBrief: mocks.validateBrief,
}))
vi.mock('../audio/arrange', () => ({ duration: mocks.duration }))
vi.mock('../timeline/projects', () => ({
  fresh: mocks.fresh,
  list: mocks.list,
  projectWriter: mocks.projectWriter,
}))
vi.mock('../timeline/Overview', () => ({ Overview: () => <div data-testid="overview" /> }))
vi.mock('./campaignStore', () => ({
  campaigns: {
    plans: {
      where: () => ({
        equals: (scope: string) => ({
          toArray: async () => mocks.plans.filter((plan) => plan.scope === scope),
        }),
      }),
      get: mocks.getPlan,
      put: mocks.putPlan,
      add: mocks.addPlan,
    },
    downloads: {
      where: () => ({
        anyOf: () => ({ toArray: async () => mocks.downloads }),
      }),
    },
    transaction: async (_mode: string, _table: unknown, fn: () => Promise<void>) => fn(),
  },
}))
vi.mock('./recoveryExport', () => ({ toBase64: mocks.toBase64 }))
vi.mock('./store', () => ({ licenseStatus: () => ({ label: 'Active', tone: 'pass' }) }))
vi.mock('../catalog/editions', () => ({ formats: { wav: 'WAV', mp3: 'MP3' } }))
vi.mock('../orders/db', () => ({
  db: {
    smartAccounts: {
      where: (index: string) => ({
        equals: () => ({
          filter: () => ({ toArray: async () => index === 'networkId' ? mocks.accounts : [] }),
        }),
      }),
      put: async () => {},
    },
    agentSessions: {
      get: async () => undefined,
      put: async () => {},
    },
  },
}))
vi.mock('dexie', () => ({
  Dexie: class {
    version() {
      return { stores: () => ({ upgrade: () => {} }) }
    }
  },
  liveQuery: (fn: () => Promise<unknown>) => ({
    subscribe(observer: { next: (value: unknown) => void; error: (error: unknown) => void }) {
      let active = true
      Promise.resolve()
        .then(fn)
        .then(
          (value) => active && observer.next(value),
          (error) => active && observer.error(error),
        )
      return { unsubscribe: () => (active = false) }
    },
  }),
}))
vi.mock('@stemproof/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stemproof/ui')>()
  return { ...actual, SoundField: () => null, SleevePrint: () => null, PageSkeleton: () => null }
})

import { saveManualReview, clearManualReview } from '../supervisor/manualReview'
import Campaigns from './Campaigns'

const briefA = {
  schema: 'stemproof/brief/1',
  useCode: 1,
  campaignId: 'campaign-aaaa',
  recipientId: 'recipient-aaaa',
  label: 'Northstar / Launch',
  useAt: '1800000000',
}
const briefB = {
  ...briefA,
  campaignId: 'campaign-bbbb',
  recipientId: 'recipient-bbbb',
  label: 'Sunset / Social',
  useAt: '',
}
const briefGuest = {
  ...briefA,
  campaignId: 'guestcamp',
  recipientId: 'guestrecp',
  label: 'Guest / Plan',
}

function planFor(brief: typeof briefA, overrides: Record<string, unknown> = {}) {
  return {
    scope: 'acct',
    id: brief.campaignId + '-' + brief.recipientId,
    brief,
    requirements: 'Deliver 30s cut',
    budget: '2',
    updated: 1000,
    ...overrides,
  }
}

function orderFor(overrides: Record<string, unknown> = {}) {
  return {
    state: 'settled',
    txHash: 'tx1234567890abcdef',
    account: 'me',
    ledger: 10,
    digest: 'orderdigest',
    editionDigest: 'edition1234567890',
    masterDigest: 'masterdigest',
    proof: new Uint8Array([1, 2]),
    ids: ['stem-one', 'stem-two'],
    titles: ['Warm Drums', 'Bright Keys'],
    artists: ['Mira', 'Nova'],
    created: 1700000000000,
    projectId: 'mix-1',
    brief: briefA,
    order: {
      purchase: {
        items: [
          { slot: 0, payee: 'payee-alpha', price: '10000000' },
          { slot: 1, payee: 'me', price: '5000000' },
        ],
      },
      privateTerms: [
        {
          campaignId: briefA.campaignId,
          recipientId: briefA.recipientId,
          useCode: 1,
          validFrom: '1700000000',
          validUntil: '1900000000',
        },
        {
          campaignId: briefA.campaignId,
          recipientId: briefA.recipientId,
          useCode: 1,
          validFrom: '1700000000',
          validUntil: '1900000000',
        },
      ],
    },
    cuts: [
      {
        format: 'wav',
        editionDigest: 'cutedition123456',
        masterDigest: 'cutmaster',
        recipe: new Uint8Array([3, 4]),
        signature: 'cutedition123456',
      },
    ],
    ...overrides,
  }
}

function mixFor(id: string, name: string, brief = briefA, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name,
    updated: 1700000001000,
    parent: undefined,
    archivedAt: undefined,
    licensing: {
      brief,
      ids: { campaignId: brief.campaignId, recipientId: brief.recipientId },
      client: '',
      campaign: '',
      useAt: '',
    },
    session: { sources: [{ id: 'source-1' }], tracks: [{}], clips: [{}] },
    ...overrides,
  }
}

const reviewFixture = {
  id: 'review-1',
  projectTitle: 'Warm Drums',
  campaignLabel: 'Northstar / Launch',
  campaignId: briefA.campaignId,
  expiresAt: '2030-01-01T00:00:00.000Z',
  status: 'pending' as const,
  decidedAt: null,
  decisionVersionId: null,
  decisionAuthor: null,
  decisionNote: null,
  deliveryVersionId: null,
  revoked: false,
  txHash: orderFor().txHash,
  editionDigest: orderFor().editionDigest,
  versions: [{ id: 'v1', label: 'V1', versionNumber: 1, notes: '', durationSeconds: 30, sourceProject: 'mix-1' }],
  comments: [
    {
      id: 'comment-1',
      versionId: 'v1',
      timestampMs: 1500,
      authorName: 'Client',
      body: 'Trim the intro',
      createdAt: '2030-01-01T00:00:00.000Z',
      resolved: false,
    },
    {
      id: 'comment-2',
      versionId: 'v1',
      timestampMs: 2500,
      authorName: 'Client',
      body: 'Resolved point',
      createdAt: '2030-01-01T00:00:00.000Z',
      resolved: true,
    },
  ],
  commentCount: 2,
  decisions: [
    {
      status: 'approved' as const,
      versionId: 'v1',
      decidedAt: '2030-01-01T00:00:00.000Z',
      authorName: 'Client',
      note: 'Looks good',
      previewHash: null,
    },
  ],
}

function stubCommon() {
  mocks.plans = [planFor(briefA), planFor(briefB)]
  mocks.downloads = [{ txHash: orderFor().txHash, name: 'Warm Drums WAV', at: 1700000002000 }]
  mocks.history.mockResolvedValue([orderFor()])
  mocks.list.mockResolvedValue([
    mixFor('mix-1', '30s Brand Film'),
    mixFor('mix-2', 'Version two', briefA, { parent: 'mix-1' }),
  ])
  mocks.listProducerReviews.mockResolvedValue([reviewFixture])
  mocks.newBriefIds.mockReturnValue({ campaignId: 'newcamp', recipientId: 'newrecp' })
  mocks.validateBrief.mockImplementation((value: unknown) => value)
  mocks.readBriefFile.mockResolvedValue({ ...briefA, campaignId: 'importcamp', recipientId: 'importrecp', label: 'Import / Brief' })
  mocks.duration.mockReturnValue(96000)
  mocks.toBase64.mockImplementation((bytes: Uint8Array) => Array.from(bytes).join(','))
  mocks.fresh.mockImplementation(() => mixFor('fresh-mix', 'Untitled mix'))
  mocks.projectWriter.mockReturnValue(vi.fn(async () => {}))
  mocks.addPlan.mockResolvedValue(undefined)
  mocks.putPlan.mockImplementation(async (plan: Record<string, unknown>) => {
    mocks.plans = [...mocks.plans.filter((p) => !(p.scope === plan.scope && p.id === plan.id)), plan]
  })
  mocks.getPlan.mockImplementation(async ([scope, id]: [string, string]) =>
    mocks.plans.find((plan) => plan.scope === scope && plan.id === id),
  )
  mocks.wallet = { account: 'me' }
  location.hash = ''
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.accounts = []
  stubCommon()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Campaigns', () => {
  it('combines direct XLM and passkey spend once, scoped to the campaign and asset', async () => {
    const plan = planFor(briefA, { budget: '15' })
    mocks.plans = [plan]
    const row = { contractId: 'a', campaignId: plan.id, spent: '75000000', budgetCap: '150000000',
      assetSymbol: 'XLM', delegates: [], budgetCheckedAt: Date.now() }
    mocks.accounts = [row, { ...row, contractId: 'b', campaignId: 'other' }, { ...row, contractId: 'c', assetSymbol: 'USDC' }]
    render(<Campaigns scope="acct" selected={plan.id} />)
    expect(await screen.findByText('8.5 / 15 XLM')).toBeTruthy()
    expect(screen.getByText('6.5 XLM remaining')).toBeTruthy()
    expect(screen.getByText('7.5 XLM via passkey · 1 XLM via Studio')).toBeTruthy()
  })
  it('lists campaigns, filters, searches, retries and shows empty states', async () => {
    render(<Campaigns scope="acct" selected={null} />)
    await screen.findByText('Northstar / Launch')
    expect(screen.getByText('Sunset / Social')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('2 campaigns · 1 XLM settled')
    expect(screen.getByText('Licensed')).toBeTruthy()
    expect(screen.getAllByText('Within budget').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Brief saved')).toBeTruthy()
    expect(screen.getAllByText('Deliver 30s cut').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('1 mix · 1 order')).toBeTruthy()
    expect(document.querySelector('.cp-panel-amount')!.textContent).toBe('1 / 2 XLM')

    // Filters.
    fireEvent.click(screen.getByRole('button', { name: 'Purchased (1)' }))
    expect(screen.queryByText('Sunset / Social')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Drafts (1)' }))
    expect(screen.queryByText('Northstar / Launch')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'All (2)' }))
    expect(screen.getByText('Northstar / Launch')).toBeTruthy()

    // Search and clear.
    fireEvent.change(screen.getByLabelText('Search campaigns'), { target: { value: 'northstar' } })
    expect(screen.getByText('1 campaign · 1 XLM settled')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    fireEvent.click(screen.getByRole('button', { name: 'Drafts (1)' }))
    fireEvent.change(screen.getByLabelText('Search campaigns'), { target: { value: 'northstar' } })
    expect(screen.getByText('No matching campaigns.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Show all campaigns' }))
    expect(screen.getByText('Northstar / Launch')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Show all campaigns' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))

    // Unknown selected campaign notice.
    cleanup()
    render(<Campaigns scope="acct" selected="unknown-campaign" />)
    await screen.findByText('This campaign isn’t available in the current workspace.')

    // Empty workspace state.
    cleanup()
    mocks.plans = []
    mocks.list.mockResolvedValue([])
    mocks.history.mockResolvedValue([])
    render(<Campaigns scope="acct" selected={null} />)
    await screen.findByText('Start with the client brief')
    expect(screen.getByRole('link', { name: /Open Studio/ })).toBeTruthy()

    // Error and retry.
    cleanup()
    mocks.history.mockRejectedValueOnce(new Error('offline'))
    render(<Campaigns scope="acct" selected={null} />)
    await screen.findByText('Campaign data unavailable.')
    mocks.history.mockResolvedValue([orderFor()])
    mocks.plans = [planFor(briefA)]
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByText('Northstar / Launch')
  })

  it('creates, imports and edits campaign plans', async () => {
    render(<Campaigns scope="acct" selected={null} />)
    await screen.findByText('Northstar / Launch')

    // Import brief and remove it.
    fireEvent.click(screen.getByRole('button', { name: 'New campaign' }))
    const input = screen.getByLabelText('Import a client brief')
    fireEvent.change(input, { target: { files: [new File(['{}'], 'brief.json', { type: 'application/json' })] } })
    await screen.findByText('Import / Brief')
    fireEvent.click(screen.getByRole('button', { name: 'Remove brief' }))
    expect(screen.queryByText('Import / Brief')).toBeNull()

    // Import failure.
    mocks.readBriefFile.mockRejectedValueOnce(new Error('bad json'))
    fireEvent.change(input, { target: { files: [new File(['x'], 'brief.json', { type: 'application/json' })] } })
    await screen.findByText('Choose a valid StemProof brief.json.')

    // Create validation and save.
    fireEvent.change(screen.getByLabelText('Client'), { target: { value: 'New Client' } })
    fireEvent.change(screen.getByLabelText('Campaign name'), { target: { value: 'Spring' } })
    fireEvent.change(screen.getByLabelText('Intended use (UTC)'), { target: { value: '2027-01-01T00:00' } })
    fireEvent.change(screen.getByLabelText('Music budget (XLM)'), { target: { value: 'abc' } })
    fireEvent.change(screen.getByLabelText('Client requirements'), { target: { value: 'Short cut' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save campaign' }))
    await screen.findByRole('alert')
    fireEvent.change(screen.getByLabelText('Music budget (XLM)'), { target: { value: '1.5' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save campaign' }))
    await waitFor(() => expect(mocks.putPlan).toHaveBeenCalled())
    expect(mocks.plans.some((plan) => plan.id === 'newcamp-newrecp')).toBe(true)
    expect(location.hash).toBe('#campaigns?id=newcamp-newrecp')
    expect(screen.queryByText('New campaign')).toBeTruthy()

    // Cancel closes the form.
    fireEvent.click(screen.getByRole('button', { name: 'New campaign' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('button', { name: 'Save campaign' })).toBeNull()

    // Missing names when no brief and concurrent edit conflict.
    fireEvent.click(screen.getByRole('button', { name: 'New campaign' }))
    fireEvent.change(screen.getByLabelText('Client'), { target: { value: ' ' } })
    fireEvent.change(screen.getByLabelText('Campaign name'), { target: { value: ' ' } })
    fireEvent.change(screen.getByLabelText('Intended use (UTC)'), { target: { value: '2027-01-01T00:00' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save campaign' }))
    await screen.findByText('Enter both names.')
    fireEvent.change(screen.getByLabelText('Client'), { target: { value: 'Client' } })
    fireEvent.change(screen.getByLabelText('Campaign name'), { target: { value: 'Name' } })
    fireEvent.change(screen.getByLabelText('Intended use (UTC)'), { target: { value: '2027-01-01T00:00' } })
    mocks.getPlan.mockResolvedValueOnce({ updated: 999 })
    fireEvent.click(screen.getByRole('button', { name: 'Save campaign' }))
    await screen.findByText('A saved plan already exists. Reopen the campaign to see it.')
    // Non-Error rejection uses the fallback message.
    mocks.putPlan.mockRejectedValueOnce('oops')
    mocks.getPlan.mockResolvedValueOnce(undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Save campaign' }))
    await screen.findByText('Could not save this plan.')
  })

  it('shows guest plan copy, wallet prompts and no-wallet workspaces', async () => {
    mocks.plans = [planFor(briefGuest, { scope: 'guest', id: 'guestcamp-guestrecp', requirements: 'Guest notes' })]
    mocks.history.mockResolvedValue([])
    mocks.list.mockResolvedValue([])
    render(<Campaigns scope="acct" selected="guestcamp-guestrecp" />)
    await screen.findByText('A guest plan exists for this brief on this device. Copy its budget and requirements to this local workspace?')
    fireEvent.click(screen.getByRole('button', { name: 'Copy guest plan' }))
    await waitFor(() => expect(mocks.addPlan).toHaveBeenCalled())
    expect(mocks.addPlan.mock.calls[0]![0]).toMatchObject({ scope: 'acct', id: 'guestcamp-guestrecp' })

    // Copy failure switches to the error view.
    cleanup()
    mocks.addPlan.mockRejectedValueOnce(new Error('denied'))
    render(<Campaigns scope="acct" selected="guestcamp-guestrecp" />)
    await screen.findByText('A guest plan exists for this brief on this device. Copy its budget and requirements to this local workspace?')
    fireEvent.click(screen.getByRole('button', { name: 'Copy guest plan' }))
    await screen.findByText('Campaign data unavailable.')

    // No wallet: connect CTA, no filters and offline budget labels.
    cleanup()
    mocks.wallet = undefined
    mocks.plans = [planFor(briefA), planFor(briefA, { scope: 'guest', id: briefA.campaignId + '-' + briefA.recipientId, budget: '4' })]
    mocks.history.mockResolvedValue([])
    mocks.list.mockResolvedValue([mixFor('mix-1', '30s Brand Film')])
    render(<Campaigns scope="acct" selected={null} />)
    await screen.findByText('Northstar / Launch')
    expect(screen.getByRole('button', { name: /Connect paying wallet/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Connect paying wallet/ }))
    expect(mocks.setPickerOpen).toHaveBeenCalledWith(true)
    expect(screen.getByText('2 XLM')).toBeTruthy()
    fireEvent.click(screen.getByText('Northstar / Launch').closest('a')!)
    expect(screen.getByRole('button', { name: /Connect paying wallet/ })).toBeTruthy()
    cleanup()
    // Selecting a campaign in the no-wallet render would open Workspace; do that directly below.
    mocks.plans = [planFor(briefA)]
    mocks.list.mockResolvedValue([mixFor('mix-1', '30s Brand Film')])
    mocks.history.mockResolvedValue([orderFor()])
    render(<Campaigns scope="acct" selected={briefA.campaignId + '-' + briefA.recipientId} />)
    await screen.findByText('Connect the paying wallet to include purchases, expenditure and reviews.')
    expect(screen.getByText('Expenditure unavailable')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Export evidence' })).toBeNull()
    expect(screen.getByRole('button', { name: /Connect paying wallet/ })).toBeTruthy()
  })

  it('drives every campaign workspace tab, review refresh and evidence export', async () => {
    const writer = vi.fn(async () => {})
    mocks.projectWriter.mockReturnValue(writer)
    render(<Campaigns scope="acct" selected={briefA.campaignId + '-' + briefA.recipientId} />)
    await screen.findByRole('heading', { name: 'Northstar / Launch' })
    expect(screen.getByRole('tablist', { name: 'Campaign sections' })).toBeTruthy()
    expect(screen.getByText('Deliverables', { selector: 'h2' })).toBeTruthy()
    expect(screen.getAllByText('30s Brand Film').length).toBeGreaterThan(0)
    expect(screen.getByText('1 version')).toBeTruthy()
    expect(screen.getByText('1 recording')).toBeTruthy()
    expect(screen.getByText('1 track · 1 clip')).toBeTruthy()
    expect(screen.getByText('Open mix')).toBeTruthy()
    expect(screen.getByText('WAV')).toBeTruthy()

    // Download brief and edit plan.
    fireEvent.click(screen.getByRole('button', { name: /Download brief/ }))
    expect(mocks.download).toHaveBeenCalledWith('brief.json', expect.any(Blob))
    fireEvent.click(screen.getByRole('button', { name: /Edit plan/ }))
    expect(screen.getByText('Edit plan', { selector: 'h2' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Client requirements'), { target: { value: 'Updated requirements' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save campaign' }))
    await waitFor(() => expect(mocks.putPlan).toHaveBeenCalled())
    expect(mocks.putPlan.mock.calls.at(-1)![0]).toMatchObject({ requirements: 'Updated requirements' })
    expect(screen.queryByText('Edit plan', { selector: 'h2' })).toBeNull()
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await screen.findByText('Updated requirements')

    // New mix form validation and creation.
    fireEvent.click(screen.getByRole('button', { name: /New mix/ }))
    fireEvent.change(screen.getByLabelText('Deliverable name'), { target: { value: ' ' } })
    fireEvent.click(screen.getByRole('button', { name: /Create in Studio/ }))
    await screen.findByText('Name the mix.')
    fireEvent.change(screen.getByLabelText('Deliverable name'), { target: { value: 'New 15s cut' } })
    fireEvent.click(screen.getByRole('button', { name: /Create in Studio/ }))
    await waitFor(() => expect(writer).toHaveBeenCalled())
    expect((writer.mock.calls[0] as unknown[])[0]).toMatchObject({ name: 'New 15s cut' })
    expect(location.hash).toContain('#studio?project=fresh-mix')

    // Review refresh success and error.
    fireEvent.click(screen.getByRole('button', { name: /Check reviews/ }))
    await screen.findByText(/Decisions checked/)
    expect(screen.getAllByText('Unconfirmed').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: /Check reviews/ }))
    await waitFor(() => expect(mocks.listProducerReviews).toHaveBeenCalledTimes(2))

    // Export evidence with review snapshot.
    fireEvent.click(screen.getByRole('button', { name: /Export evidence/ }))
    expect(mocks.download).toHaveBeenCalledWith('campaign-campaign-aaa.json', expect.any(Blob))
    const blob = mocks.download.mock.calls.find((call) => String(call[0]).startsWith('campaign-'))![1] as Blob
    const report = JSON.parse(await blob.text())
    expect(report.schema).toBe('stemproof/campaign-report/1')
    expect(report.spentStroops).toBe('10000000')
    expect(report.purchases[0].editions[0].format).toBe('wav')
    expect(report.purchases[0].settlementProofBase64).toBe('1,2')
    expect(report.reviewsCheckedAt).toBeTruthy()

    // Music tab.
    fireEvent.click(screen.getByRole('tab', { name: 'Music' }))
    expect(screen.getByRole('heading', { name: 'Contributor payments' })).toBeTruthy()
    expect(screen.getAllByText('payee-alpha').length).toBeGreaterThan(0)
    expect(screen.getAllByText('1 XLM').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Warm Drums').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Mira').length).toBeGreaterThan(0)

    // Deliverables tab.
    fireEvent.click(screen.getByRole('tab', { name: 'Deliverables' }))
    expect(screen.getAllByText('30s Brand Film').length).toBeGreaterThan(0)

    // Reviews tab.
    fireEvent.click(screen.getByRole('tab', { name: 'Reviews' }))
    expect(screen.getByText('Client reviews', { selector: 'h2' })).toBeTruthy()
    expect(screen.getByText('Trim the intro')).toBeTruthy()
    expect(screen.getByText('1 open comment')).toBeTruthy()
    expect(screen.getAllByText('Warm Drums').length).toBeGreaterThan(0)
    expect(screen.getByText('Trim the intro')).toBeTruthy()
    expect(screen.getByText('Awaiting decision')).toBeTruthy()

    // Rights tab.
    fireEvent.click(screen.getByRole('tab', { name: 'Rights' }))
    expect(screen.getByText('License windows', { selector: 'h2' })).toBeTruthy()
    expect(screen.getByText('campaign-aaaa')).toBeTruthy()
    expect(screen.getByText('Inspect order')).toBeTruthy()

    // Activity tab.
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }))
    expect(screen.getByText('Delivery history', { selector: 'h2' })).toBeTruthy()
    expect(screen.getByText(/Campaign plan saved/)).toBeTruthy()
    expect(screen.getByText(/Last mix edit · 30s Brand Film/)).toBeTruthy()
    expect(screen.getByText(/Checkout · tx1234567890abcdef · settled/)).toBeTruthy()
    expect(screen.getByText(/Download requested · Warm Drums WAV/)).toBeTruthy()

    fireEvent.click(screen.getByRole('tab', { name: 'Reviews' }))
    mocks.listProducerReviews.mockRejectedValueOnce(new Error('denied'))
    fireEvent.click(screen.getByRole('button', { name: /Refresh reviews/ }))
    await screen.findByText('Could not load reviews. Check wallet access and retry.')
  })

  it('handles empty workspace content and review edge states', async () => {
    mocks.plans = [planFor(briefA), planFor(briefB, { requirements: '', budget: '' })]
    mocks.history.mockResolvedValue([])
    mocks.list.mockResolvedValue([])
    cleanup()
    render(<Campaigns scope="acct" selected={briefB.campaignId + '-' + briefB.recipientId} />)
    await screen.findByText('Sunset / Social', { selector: 'h1' })
    expect(screen.getByText('Start a mix for each cut. Studio will attach this brief.')).toBeTruthy()
    expect(screen.getByText('No requirements saved.')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Music' }))
    expect(screen.getByText('No paid contributors in this view.')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Reviews' }))
    expect(screen.getByText('Authorize a refresh to check client decisions and open comments.')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Rights' }))
    expect(screen.getByText('No purchases in this view.')).toBeTruthy()
    expect((screen.getByRole('button', { name: /Export evidence/ }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('tab', { name: 'Activity' }))
    expect(screen.getByText(/Campaign plan saved/)).toBeTruthy()
  })

  it('covers payout splits, local review matching, empty search reset and form cancel', async () => {
    const base = orderFor()
    const twoPayees = orderFor({
      order: {
        ...base.order,
        purchase: {
          items: [
            { slot: 0, payee: 'payee-alpha', price: '10000000' },
            { slot: 1, payee: 'payee-beta', price: '5000000' },
          ],
        },
      },
    })
    mocks.plans = [planFor(briefA), planFor(briefB)]
    mocks.history.mockResolvedValue([twoPayees])
    mocks.list.mockResolvedValue([mixFor('mix-1', '30s Brand Film')])
    mocks.listProducerReviews.mockResolvedValue([
      {
        ...reviewFixture,
        id: 'local-review',
        txHash: undefined,
        campaignId: undefined,
        comments: [],
        commentCount: 0,
        versions: [{ ...reviewFixture.versions[0], sourceProject: 'mix-1' }],
      },
    ])
    render(<Campaigns scope="acct" selected={briefA.campaignId + '-' + briefA.recipientId} />)
    await screen.findByRole('heading', { name: 'Northstar / Launch' })
    expect(document.querySelectorAll('.cp-split span')).toHaveLength(2)

    fireEvent.click(screen.getByRole('button', { name: /New mix/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('button', { name: /Create in Studio/ })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /Check reviews/ }))
    await screen.findByText(/Decisions checked/)
    fireEvent.click(screen.getByRole('tab', { name: 'Reviews' }))
    expect(screen.getByText('1 matching review links')).toBeTruthy()
    expect(screen.getByText('Draft feedback · Matched by project and label only')).toBeTruthy()

    cleanup()
    render(<Campaigns scope="acct" selected={null} />)
    await screen.findByText('Sunset / Social')
    fireEvent.click(screen.getByRole('button', { name: 'Drafts (1)' }))
    fireEvent.change(screen.getByLabelText('Search campaigns'), { target: { value: 'northstar' } })
    await screen.findByText('No matching campaigns.')
    fireEvent.click(document.querySelector('.cp-empty-panel button')!)
    await screen.findByText('Sunset / Social')
    expect(screen.queryByText('No matching campaigns.')).toBeNull()
  })

  it('opens the wallet picker from a selected campaign without a wallet', async () => {
    mocks.wallet = undefined
    mocks.plans = [planFor(briefA)]
    mocks.history.mockResolvedValue([])
    mocks.list.mockResolvedValue([mixFor('mix-1', '30s Brand Film')])
    render(<Campaigns scope="acct" selected={briefA.campaignId + '-' + briefA.recipientId} />)
    await screen.findByRole('heading', { name: 'Northstar / Launch' })
    fireEvent.click(screen.getByRole('button', { name: /Connect paying wallet/ }))
    expect(mocks.setPickerOpen).toHaveBeenCalledWith(true)
  })

  it('retains manual review handoff details across wallet connect remount and clears on dismiss', async () => {
    clearManualReview()
    saveManualReview({
      procurementId: 'proc-handoff-1',
      reason: 'private_offer',
      message: 'Private negotiated offers require manual approval.',
      stemId: 'Private Strings',
      assetSymbol: 'USDC',
      amountUnits: '50000000',
      payee: 'GPAYEE123',
      requiredRightsMask: 1,
      privateOffer: true,
      campaignId: briefA.campaignId + '-' + briefA.recipientId,
      savedAt: new Date().toISOString(),
    })
    mocks.wallet = undefined
    mocks.plans = [planFor(briefA)]
    mocks.history.mockResolvedValue([])
    mocks.list.mockResolvedValue([mixFor('mix-1', '30s Brand Film')])
    const selected = briefA.campaignId + '-' + briefA.recipientId
    const { rerender } = render(<Campaigns key="offline" scope="acct" selected={selected} procurement="proc-handoff-1" />)
    await screen.findByText('Manual review required')
    expect(screen.getByText('Private Strings')).toBeTruthy()
    expect(screen.getByText('5 USDC')).toBeTruthy()
    expect(screen.getByText('Distribute')).toBeTruthy()
    expect(screen.getByText('GPAYEE123')).toBeTruthy()
    expect(screen.getByText('Zero spend executed')).toBeTruthy()

    // Simulate App.tsx remounting Campaigns when wallet connects (key={wallet?.account}).
    mocks.wallet = { account: 'GBUYER' }
    rerender(<Campaigns key="GBUYER" scope="acct" selected={selected} procurement="proc-handoff-1" />)
    await screen.findByText('Manual review required')
    expect(screen.getByText('Private Strings')).toBeTruthy()
    expect(screen.getByText('5 USDC')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Manual review required')).toBeNull()
    expect(sessionStorage.getItem('stemproof.manualReview')).toBeNull()
  })
})
