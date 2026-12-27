// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PayoutWallet } from '@stemproof/stellar'

const mocks = vi.hoisted(() => ({
  listings: vi.fn(),
  toggleFavorite: vi.fn(),
  listFavorites: vi.fn(),
  listCollections: vi.fn(),
  createCollection: vi.fn(),
  deleteCollection: vi.fn(),
  toggleStemInCollection: vi.fn(),
  audition: {
    activeId: undefined as string | undefined,
    playing: false,
    loadingId: undefined as string | undefined,
    samples: undefined as Float32Array | undefined,
    currentTime: 0,
    duration: 0,
    error: '',
    toggle: vi.fn(),
    stop: vi.fn(),
    seek: vi.fn(),
  },
}))

vi.mock('../catalog/ReportRecording', () => ({ ReportRecording: () => <span>Report</span> }))
vi.mock('../catalog/RecordingCover', () => ({ RecordingCover: () => <span>Cover</span> }))
vi.mock('./MusicianProfile', () => ({ MusicianProfile: () => null }))
vi.mock('../catalog/arrangement', () => ({
  listings: mocks.listings,
  packName: (row: { tags?: string[] }) => row.tags?.find((tag) => tag.startsWith('Pack: '))?.slice(6),
  editRights: [
    [4, 'Offset'],
    [8, 'Gain'],
    [16, 'Mute'],
    [32, 'Recut'],
    [64, 'Recut shorter'],
  ],
}))
vi.mock('../catalog/api', () => ({
  MUSICAL_KEYS: [
    { canonical: 'C major', camelot: '8B' },
    { canonical: 'A minor', camelot: '8A' },
  ],
  camelotForKey: (key: string | null) => (key === 'C major' ? '8B' : undefined),
  isPreviewOnly: (stem: { grant: { allowedFlags: number } }) => (stem.grant.allowedFlags & 3) !== 3,
  isSelfOwned: (stem: { grant: { payee: string } }, account?: string) => stem.grant.payee === account,
  issue: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock('./favorites', () => ({
  listFavorites: mocks.listFavorites,
  listCollections: mocks.listCollections,
  createCollection: mocks.createCollection,
  deleteCollection: mocks.deleteCollection,
  toggleFavorite: mocks.toggleFavorite,
  toggleStemInCollection: mocks.toggleStemInCollection,
}))
vi.mock('./useAudition', () => ({ useAudition: () => mocks.audition }))

import { Marketplace } from './Marketplace'

const wallet = { account: 'GACCOUNT' } as unknown as PayoutWallet

function stem(id: string, overrides: Record<string, unknown> = {}) {
  const first = id.startsWith('1')
  const second = id.startsWith('2')
  const third = id.startsWith('3')
  return {
    id,
    title: first ? 'Warm Drums' : second ? 'Bright Keys' : 'Quiet Bass',
    artistName: 'Mira',
    tags: first ? ['Pack: First', 'Warm'] : [],
    genre: first ? 'Electronic' : 'House',
    bpm: second ? null : first ? 110 : 90,
    musicalKey: first ? 'C major' : null,
    frames: 96000,
    channels: second ? 2 : 1,
    durationSeconds: 2,
    seeded: true,
    active: true,
    grant: {
      networkId: 'n',
      checkout: 'c',
      nativeSac: 's',
      source: 'src',
      musician: 'm',
      payee: third ? wallet.account : 'other',
      minPrice: first ? '20000000' : '10000000',
      validFrom: '1700000000',
      validUntil: '2100000000',
      allowedFlags: second ? 0 : third ? 31 : 1023,
      agreementDigest: 'd',
      slot: 0,
    },
    grantSignature: 'sig',
    agreement: 'Terms for ' + id,
    ...overrides,
  }
}

const rows = [
  stem('11111111-1111-1111-1111-111111111111'),
  stem('22222222-2222-2222-2222-222222222222'),
  stem('33333333-3333-3333-3333-333333333333'),
]

function baseMocks() {
  mocks.listings.mockResolvedValue(rows)
  mocks.listFavorites.mockResolvedValue([{ stemId: rows[0]!.id, addedAt: 1 }])
  mocks.listCollections.mockResolvedValue([{ id: 'c1', name: 'Focus', stemIds: [rows[0]!.id], updatedAt: 1 }])
  mocks.toggleFavorite.mockImplementation(async (id: string) => id !== rows[0]!.id)
  mocks.createCollection.mockImplementation(async (name: string, ids: string[] = []) => ({
    id: 'c2',
    name: name.trim(),
    stemIds: ids,
    updatedAt: 2,
  }))
  mocks.deleteCollection.mockResolvedValue(undefined)
  mocks.toggleStemInCollection.mockImplementation(async (collectionId: string, stemId: string) => ({
    id: collectionId,
    name: 'Focus',
    stemIds: [stemId],
    updatedAt: 2,
  }))
  mocks.audition.activeId = undefined
  mocks.audition.playing = false
  mocks.audition.loadingId = undefined
  mocks.audition.samples = undefined
  mocks.audition.currentTime = 0
  mocks.audition.duration = 0
  mocks.audition.error = ''
  mocks.audition.toggle.mockClear()
  mocks.audition.stop.mockClear()
  mocks.audition.seek.mockClear()
}

beforeEach(() => {
  for (const key of ['listings', 'listFavorites', 'listCollections', 'createCollection', 'deleteCollection', 'toggleFavorite', 'toggleStemInCollection'] as const) {
    mocks[key].mockReset()
  }
  baseMocks()
  sessionStorage.clear()
  localStorage.clear()
  location.hash = ''
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function renderLoaded(props: Partial<Parameters<typeof Marketplace>[0]> = {}) {
  const view = render(
    <Marketplace
      projectName="Campaign Mix"
      inStudio={[rows[0]!.id]}
      wallet={wallet}
      browsing={false}
      {...props}
    />,
  )
  await screen.findByText('Warm Drums')
  return view
}

describe('Marketplace', () => {
  it('filters, sorts, paginates, plays, favorites, collects and adds stems to Studio', async () => {
    await renderLoaded()
    expect(screen.getByText(/Studio ·/).textContent).toContain('Campaign Mix')
    expect(screen.getAllByText(/stems matching/).length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Not for sale')).toBeTruthy()
    expect(screen.getByText('2 restrictions')).toBeTruthy()
    expect(screen.getByText('All edits allowed')).toBeTruthy()
    expect(screen.getAllByText('Key unset')).toHaveLength(2)
    expect(screen.getByText('BPM unset')).toBeTruthy()

    // Channel pills.
    fireEvent.click(screen.getByRole('button', { name: 'Stereo' }))
    await waitFor(() => expect(mocks.listings).toHaveBeenCalledWith(expect.stringContaining('checkout=1'), false))
    expect(screen.getByText('Bright Keys')).toBeTruthy()
    await waitFor(() => expect(screen.queryByText('Warm Drums')).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    await screen.findByText('Warm Drums')
    fireEvent.click(screen.getByRole('button', { name: 'Mono' }))
    fireEvent.click(screen.getByRole('button', { name: 'Mono' }))

    // Filters panel, escape collapse.
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }))
    expect(screen.getByRole('button', { name: /Filters/ }).getAttribute('aria-expanded')).toBe('true')
    fireEvent.keyDown(screen.getByRole('region', { name: 'Filter stems' }), { key: 'Escape' })
    expect(screen.getByRole('button', { name: /Filters/ }).getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: /Filters/ }))

    fireEvent.change(screen.getByLabelText('Genre'), { target: { value: 'Electronic' } })
    fireEvent.change(screen.getByLabelText('Musical pack'), { target: { value: 'First' } })
    fireEvent.change(screen.getByLabelText('Min BPM'), { target: { value: '90' } })
    fireEvent.change(screen.getByLabelText('Max BPM'), { target: { value: '130' } })
    fireEvent.change(screen.getByLabelText('Musical key'), { target: { value: 'C major' } })
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'XLM' } })
    fireEvent.change(screen.getByLabelText('Max price (XLM)'), { target: { value: '5' } })
    fireEvent.click(screen.getByLabelText('Gain'))
    expect(screen.getByLabelText('Gain')).toBeTruthy()
    await waitFor(() => expect(mocks.listings).toHaveBeenCalledWith(expect.stringContaining('genre=Electronic'), false), { timeout: 2000 })
    await waitFor(() => expect(mocks.listings).toHaveBeenCalledWith(expect.stringContaining('asset=XLM'), false), { timeout: 2000 })
    await waitFor(() => expect(mocks.listings).toHaveBeenCalledWith(expect.stringContaining('bpmMin=90'), false), { timeout: 2000 })
    await waitFor(() => expect(mocks.listings).toHaveBeenCalledWith(expect.stringContaining('key=C+major'), false), { timeout: 2000 })
    await waitFor(() => expect(mocks.listings).toHaveBeenCalledWith(expect.stringContaining('priceMax=50000000'), false), { timeout: 2000 })

    // Invalid BPM filter message and reset.
    fireEvent.change(screen.getByLabelText('Min BPM'), { target: { value: '200' } })
    fireEvent.change(screen.getByLabelText('Max BPM'), { target: { value: '100' } })
    expect(await screen.findByText(/Enter a BPM range from 40 to 240/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Min BPM'), { target: { value: '90' } })
    fireEvent.change(screen.getByLabelText('Max BPM'), { target: { value: '130' } })
    fireEvent.change(screen.getByLabelText('Max price (XLM)'), { target: { value: 'bad' } })
    expect(await screen.findByText('Enter a valid XLM limit. Invalid filters are ignored.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Currency'), { target: { value: 'ALL' } })
    expect(await screen.findByText('Select XLM or USDC to filter by max price. Invalid filters are ignored.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
    expect((screen.getByLabelText('Search stems') as HTMLInputElement).value).toBe('')

    // Search debounce.
    fireEvent.change(screen.getByLabelText('Search stems'), { target: { value: 'warm' } })
    await waitFor(() => expect(mocks.listings).toHaveBeenCalledWith(expect.stringContaining('q=warm'), false), { timeout: 2000 })

    // Sorting and layout.
    const sort = screen.getByLabelText('Sort stems') as HTMLSelectElement
    for (const value of ['price', 'tempo', 'title', 'catalog']) {
      fireEvent.change(sort, { target: { value } })
      expect(sort.value).toBe(value)
    }
    fireEvent.click(screen.getByRole('button', { name: 'List' }))
    expect(localStorage.getItem('sp-catalog-view')).toBe('list')
    fireEvent.click(screen.getByRole('button', { name: 'Covers' }))
    expect(localStorage.getItem('sp-catalog-view')).toBe('covers')

    // Audition toggle and seek.
    const play = screen.getByRole('button', { name: 'Play Warm Drums' })
    fireEvent.click(play)
    expect(mocks.audition.toggle).toHaveBeenCalledWith(rows[0])
    mocks.audition.activeId = rows[0]!.id
    mocks.audition.playing = true
    mocks.audition.samples = new Float32Array([0.1, 0.2])
    mocks.audition.duration = 2
    mocks.audition.currentTime = 1
    cleanup()
    await renderLoaded()
    expect(screen.getByRole('button', { name: 'Pause Warm Drums' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Seek Warm Drums'), { target: { value: '0.5' } })
    expect(mocks.audition.seek).toHaveBeenCalledWith(rows[0], 0.5)
    mocks.audition.playing = false

    // Favorites and failures.
    fireEvent.click(screen.getByRole('button', { name: 'Remove Warm Drums from favorites' }))
    await waitFor(() => expect(mocks.toggleFavorite).toHaveBeenCalledWith(rows[0]!.id))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Warm Drums to favorites' })).toBeTruthy())
    mocks.toggleFavorite.mockRejectedValueOnce(new Error('quota'))
    fireEvent.click(screen.getByRole('button', { name: 'Save Warm Drums to favorites' }))
    await screen.findByText('Could not save favorites. Check browser storage.')

    // Collect dialog toggles existing collections and creates an inline collection.
    fireEvent.click(screen.getByRole('button', { name: 'Collect (1)' }))
    await screen.findByRole('dialog')
    fireEvent.click(screen.getByRole('checkbox', { name: /Focus/ }))
    await waitFor(() => expect(mocks.toggleStemInCollection).toHaveBeenCalled())
    const inline = screen.getByLabelText('New collection for Warm Drums')
    fireEvent.change(inline, { target: { value: 'Inline Set' } })
    fireEvent.submit(inline.closest('form')!)
    await waitFor(() => expect(mocks.createCollection).toHaveBeenCalledWith('Inline Set', [rows[0]!.id]))
    fireEvent.keyDown(document, { key: 'Escape' })

    // Add to studio sets the browse URL.
    fireEvent.click(screen.getAllByRole('button', { name: 'In Studio' })[0]!)
    expect(location.hash).toBe('#marketplace?browse=' + encodeURIComponent(rows[0]!.id))
  })

  it('manages collections, empty states and saved view state', async () => {
    sessionStorage.setItem('sp-marketplace-state', JSON.stringify({
      expanded: true,
      view: 'all',
      sort: 'price',
      channelFilter: null,
      pack: '',
      genreFilter: '',
      bpmMinInput: '',
      bpmMaxInput: '',
      keyFilter: '',
      priceMaxInput: '',
      requiredFlags: 0,
      queryInput: '',
      activeCollectionId: '',
      page: 1,
      pageSize: 12,
    }))
    sessionStorage.setItem('sp-marketplace-scroll', '150')
    const scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0)
      return 1
    })
    vi.stubGlobal('cancelAnimationFrame', () => {})
    await renderLoaded()
    expect(scrollTo).toHaveBeenCalledWith(0, 150)

    // Collections view and create/delete.
    fireEvent.click(screen.getByRole('tab', { name: /Collections \(1\)/ }))
    expect(screen.getByText('Focus (1)')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Focus (1)' }))
    fireEvent.click(screen.getByLabelText('New collection name'))
    const input = screen.getByLabelText('New collection name')
    fireEvent.change(input, { target: { value: 'Autumn' } })
    mocks.listCollections.mockResolvedValueOnce([
      { id: 'c3', name: 'Autumn', stemIds: [], updatedAt: 3 },
      { id: 'c1', name: 'Focus', stemIds: [rows[0]!.id], updatedAt: 1 },
    ])
    fireEvent.submit(input.closest('form')!)
    await waitFor(() => expect(mocks.createCollection).toHaveBeenCalledWith('Autumn', []))
    await screen.findByText('Autumn (0)')
    expect(screen.getByText(/No stems in "Autumn" match/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Browse all stems' }))
    fireEvent.click(screen.getByRole('tab', { name: /Collections \(2\)/ }))

    // Delete collection with cancel then confirm, and error state.
    fireEvent.click(screen.getByLabelText('Delete collection Focus'))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(mocks.deleteCollection).not.toHaveBeenCalled()
    mocks.listCollections.mockResolvedValueOnce([
      { id: 'c3', name: 'Autumn', stemIds: [], updatedAt: 3 },
    ])
    fireEvent.click(screen.getByLabelText('Delete collection Focus'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(mocks.deleteCollection).toHaveBeenCalledWith('c1'))
    mocks.deleteCollection.mockRejectedValueOnce(new Error('Cannot delete'))
    fireEvent.click(screen.getByLabelText('Delete collection Autumn'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await screen.findByText('Cannot delete')

    // Create collection error.
    mocks.createCollection.mockRejectedValueOnce(new Error('Duplicate collection'))
    const second = screen.getByLabelText('New collection name')
    fireEvent.change(second, { target: { value: 'Focus' } })
    fireEvent.submit(second.closest('form')!)
    await screen.findByText('Duplicate collection')

    // Inline collection create error is scoped to the card dialog.
    fireEvent.click(screen.getByRole('tab', { name: /All stems/ }))
    await screen.findByText('Warm Drums')
    fireEvent.click(screen.getAllByRole('button', { name: /Collect/ })[0]!)
    await screen.findByRole('dialog')
    mocks.createCollection.mockRejectedValueOnce(new Error('Inline duplicate'))
    const inline = screen.getByLabelText(/^New collection for /)
    fireEvent.change(inline, { target: { value: 'Focus' } })
    fireEvent.submit(inline.closest('form')!)
    await screen.findByText('Inline duplicate')
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getAllByRole('button', { name: /Collect/ })[1]!)
    await screen.findByRole('dialog')
    expect(screen.queryByText('Inline duplicate')).toBeNull()

    // Favorites view and empty state.
    mocks.toggleFavorite.mockResolvedValue(false)
    fireEvent.keyDown(document, { key: 'Escape' })
    fireEvent.click(screen.getByRole('button', { name: 'Remove Warm Drums from favorites' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save Warm Drums to favorites' })).toBeTruthy())
    fireEvent.click(screen.getByRole('tab', { name: /Favorites \(0\)/ }))
    await screen.findByText('No saved favorite stems match')
    fireEvent.click(screen.getByRole('button', { name: 'Browse all stems' }))

    // Audition errors and profile closure.
    mocks.audition.error = 'Preview failed'
    cleanup()
    await renderLoaded()
    expect(screen.getByRole('alert').textContent).toContain('Preview failed')
    vi.unstubAllGlobals()
  })

  it('reloads after catalog errors and shows empty filtered results', async () => {
    mocks.listings.mockRejectedValueOnce(new Error('Catalog offline'))
    render(
      <Marketplace projectName="" inStudio={[]} wallet={wallet} browsing />,
    )
    await screen.findByText('Catalog offline')
    expect(screen.getByRole('link', { name: 'Browse for Studio' })).toBeTruthy()
    expect(mocks.listings).toHaveBeenCalledTimes(1)
    mocks.listings.mockResolvedValue([])
    fireEvent.click(screen.getByRole('button', { name: 'Reload marketplace' }))
    await screen.findByText('No stems available on Testnet yet')
    expect(screen.queryByText('Reset filters')).toBeNull()
    expect(mocks.listings).toHaveBeenLastCalledWith('checkout=1', true)
    // Filter state active when empty and reset button present.
    fireEvent.change(screen.getByLabelText('Search stems'), { target: { value: 'zzz' } })
    await screen.findByText('No stems match these filters')
    fireEvent.click(screen.getAllByRole('button', { name: 'Reset filters' })[0]!)
    expect((screen.getByLabelText('Search stems') as HTMLInputElement).value).toBe('')
  })

  it('persists assetFilter with price limit in sessionStorage and validates using the selected currency', async () => {
    sessionStorage.setItem(
      'sp-marketplace-state',
      JSON.stringify({
        expanded: true,
        view: 'all',
        sort: 'catalog',
        channelFilter: null,
        genreFilter: '',
        pack: '',
        bpmMinInput: '',
        bpmMaxInput: '',
        keyFilter: '',
        assetFilter: 'USDC',
        priceMaxInput: 'abc',
        requiredFlags: 0,
        queryInput: '',
        activeCollectionId: '',
        page: 1,
        pageSize: 12,
      }),
    )
    baseMocks()
    render(<Marketplace projectName="" inStudio={[]} wallet={wallet} browsing />)
    expect(await screen.findByText(/Enter a valid USDC limit\./)).toBeTruthy()
    const saved = JSON.parse(sessionStorage.getItem('sp-marketplace-state') ?? '{}')
    expect(saved.assetFilter).toBe('USDC')
    expect(saved.priceMaxInput).toBe('abc')
  })

  it('shows Negotiable and ML-DSA-44 labels and sorts XLM and USDC separately by price', async () => {
    const usdcContract = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
    const mixedRows = [
      stem('44444444-4444-4444-4444-444444444444', {
        title: 'Cheap USDC',
        grant: { ...rows[0]!.grant, asset: usdcContract, minPrice: '1000000' },
      }),
      stem('55555555-5555-5555-5555-555555555555', {
        title: 'Negotiable XLM',
        seeded: false,
        grant: { ...rows[0]!.grant, minPrice: '30000000', pqKeyId: 'a'.repeat(64) },
      }),
    ]
    mocks.listings.mockResolvedValue(mixedRows)
    render(<Marketplace projectName="" inStudio={[]} wallet={wallet} browsing={false} />)
    await screen.findByText('Negotiable XLM')
    expect(screen.getByText('Negotiable')).toBeTruthy()
    expect(screen.getByText('ML-DSA-44')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Sort stems'), { target: { value: 'price' } })
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)
    expect(headings).toEqual(['Negotiable XLM', 'Cheap USDC'])
  })
})
