// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from '../audio/arrange'
import { Context } from './state'

const mocks = vi.hoisted(() => ({
  capabilities: vi.fn(),
  ask: vi.fn(),
  render: vi.fn(),
  compile: vi.fn(),
  duck: vi.fn(),
  arrangeEdition: vi.fn(),
  decodeMix: vi.fn(),
  editionBlockers: vi.fn(),
  applyPermission: vi.fn(),
  listings: vi.fn(),
  available: vi.fn(),
  shortlist: vi.fn(),
  materialize: vi.fn(),
  recheck: vi.fn(),
  hasDelegateKey: vi.fn(),
  isContractAllowed: vi.fn(),
  readOnChainBalance: vi.fn(),
  submitDelegatedCheckoutV4: vi.fn(),
  registerPayment: vi.fn(async () => {}),
  fetchV4SaOfferings: vi.fn(),
  procureStemWithX402: vi.fn(),
  loadStems: vi.fn(),
  pendingCheckouts: [] as unknown[],
  quoteMix: vi.fn(),
  wallet: { current: { account: 'GACCOUNT' } as { account: string } | null },
}))

vi.mock('./Audition', () => ({
  Constraints: ({ retry }: { retry: () => void }) => (
    <button type="button" onClick={retry}>
      Retry constraints
    </button>
  ),
  Lanes: ({ replace }: { replace: (index: number) => void }) => (
    <button type="button" onClick={() => replace(0)}>
      Replace lane
    </button>
  ),
}))
vi.mock('../audio/arrange', () => ({
  duration: (session: { clips: Array<{ start: number; from: number; to: number }> }) =>
    Math.max(0, ...session.clips.map((clip) => clip.start + clip.to - clip.from)),
  getLimits: () => ({ unity: 100, frames: 1_000_000, sources: 8, tracks: 8, clips: 20, bytes: 1_000_000 }),
}))
vi.mock('../catalog/arrangement', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../catalog/arrangement')>()),
  applyPermission: mocks.applyPermission,
  listings: mocks.listings,
}))
vi.mock('../wallet/WalletContext', () => ({ useWallet: () => ({ wallet: mocks.wallet.current }) }))
vi.mock('../timeline/score', () => ({ duck: mocks.duck }))
vi.mock('../catalog/editions', () => ({
  arrangeEdition: mocks.arrangeEdition,
  decodeMix: mocks.decodeMix,
  editionBlockers: mocks.editionBlockers,
}))
vi.mock('./Reference', () => ({
  Reference: ({ rank }: { rank: (scores?: Map<string, number>) => void }) => (
    <button type="button" onClick={() => rank(new Map([['stem-1', 0.9]]))}>
      Rank reference
    </button>
  ),
}))
vi.mock('./Advice', () => ({ Advice: () => <div data-testid="advice" /> }))
vi.mock('./Media', () => ({
  Media: ({ suggest }: { suggest: (text: string) => void }) => (
    <button type="button" onClick={() => suggest('media cue')}>
      Suggest from media
    </button>
  ),
}))
vi.mock('./client', () => ({ ask: mocks.ask, capabilities: mocks.capabilities }))
vi.mock('./audio', () => ({ render: mocks.render }))
vi.mock('./compile', () => ({ compile: mocks.compile }))
vi.mock('./selection', async () => {
  const actual = await vi.importActual<typeof import('./selection')>('./selection')
  return {
    available: mocks.available,
    shortlist: mocks.shortlist,
    materialize: mocks.materialize,
    recheck: mocks.recheck,
    optionAsset: actual.optionAsset,
    formatOptionPrice: actual.formatOptionPrice,
    currencyExcludedMentions: actual.currencyExcludedMentions,
    formatCurrencyExclusions: actual.formatCurrencyExclusions,
  }
})
vi.mock('../../../../packages/stellar/src/delegateKeystore', () => ({
  hasDelegateKey: mocks.hasDelegateKey,
}))
vi.mock('../../../../packages/stellar/src/registerPayment', () => ({
  registerPayment: mocks.registerPayment,
}))
vi.mock('../../../../packages/stellar/src/smartAccountTx', () => ({
  computeV4SaOrderDigest: () => '11'.repeat(32),
  agentTermsDigest: () => '22'.repeat(32),
  isContractAllowed: mocks.isContractAllowed,
  readOnChainBalance: mocks.readOnChainBalance,
  submitDelegatedCheckoutV4: mocks.submitDelegatedCheckoutV4,
}))
vi.mock('./agentMix', async () => {
  const actual = await vi.importActual<typeof import('./agentMix')>('./agentMix')
  return {
    loadStems: mocks.loadStems,
    loadAgentLibrary: async (fetcher: unknown, signal: unknown) => ({
      stems: await mocks.loadStems(fetcher, signal),
      pendingCheckouts: mocks.pendingCheckouts,
    }),
    findPendingCheckout: actual.findPendingCheckout,
    quoteMix: mocks.quoteMix,
    x402BlockReason: actual.x402BlockReason,
  }
})

import { Supervisor } from './Supervisor'
import { AgentControls } from './AgentControls'
import { HumanApprovalRequiredError, QuarantinedDeliverableError } from './agentClient'
import { db } from '../orders/db'
import { TESTNET_USDC } from '@stemproof/stellar'
import { TESTNET } from '../../../../packages/stellar/src/deployment'

const originalCreateObjectURL = URL.createObjectURL
const originalRevokeObjectURL = URL.revokeObjectURL
let hashBefore = ''

function listing(id = 'stem-1', overrides: Record<string, unknown> = {}) {
  return {
    id,
    title: 'Drums',
    artistName: 'Mira',
    tags: [],
    frames: 48000,
    channels: 1,
    active: true,
    grant: {
      networkId: 'n',
      checkout: 'c',
      nativeSac: 's',
      source: 'src',
      musician: 'm',
      payee: 'other',
      minPrice: '10000000',
      validFrom: '1700000000',
      validUntil: '2100000000',
      allowedFlags: 895,
      agreementDigest: 'd',
      slot: 0,
    },
    grantSignature: 'sig',
    agreement: 'agree',
    ...overrides,
  } as never
}

const source = {
  id: 'pcm',
  name: 'Drums source',
  channels: 1,
  frames: 48000,
  pcm: new Uint8Array(2),
  listing: listing(),
}

const projectSession = {
  sources: [source],
  tracks: [{ gain: 100, pan: 0, mute: false }],
  clips: [{ source: 0, track: 0, start: 0, from: 0, to: 48000 }],
} as unknown as Session

const nextSession = {
  ...projectSession,
  clips: [{ source: 0, track: 0, start: 48000, from: 0, to: 48000 }],
} as unknown as Session

const option = {
  rows: [listing()],
  clips: projectSession.clips,
  price: 10000000n,
  score: 1,
}

const selected = { option, session: projectSession, wav: new Blob(['wav']) }

const specs = {
  seconds: 30,
  reveal: null,
  cueInstrument: null,
  instruments: [],
  preferences: [],
  minBpm: null,
  maxBpm: null,
  key: null,
  maxXlm: null,
  edits: [],
}

function makeProject(overrides: Record<string, unknown> = {}) {
  return {
    id: 'project-1',
    name: 'Ad mix',
    session: projectSession,
    licensing: {
      client: 'Client',
      campaign: 'Campaign',
      useAt: '2000000000',
      ids: { campaignId: 'a'.repeat(64), recipientId: 'b'.repeat(64) },
      brief: {
        schema: 'stemproof/brief/1',
        campaignId: 'a'.repeat(64),
        recipientId: 'b'.repeat(64),
        label: 'Client / Campaign',
        useCode: 1,
        useAt: '2000000000',
      },
    },
    canPropose: true,
    newProject: vi.fn(async () => {}),
    commitProposal: vi.fn(async () => {}),
    ...overrides,
  }
}

function controlsFixture() {
  return {
    picture: {
      file: new File([new Uint8Array(4)], 'film.mp4', { type: 'video/mp4' }),
      url: 'blob:film',
      frames: 96000,
      markers: [],
    },
    set: vi.fn(),
  }
}

function Host({
  initial,
  send,
  project,
  controls,
  offers,
  review,
  disabled,
  stop,
}: {
  initial?: Record<string, unknown>
  send?: ReturnType<typeof vi.fn>
  project?: ReturnType<typeof makeProject>
  controls?: ReturnType<typeof controlsFixture>
  offers?: unknown[]
  review?: () => void
  disabled?: boolean
  stop?: () => void
}) {
  const [state, setState] = useState({
    open: true,
    prompt: '',
    guest: '',
    date: '',
    options: [] as import('./selection').Option[],
    position: 0,
    ...initial,
  })
  return (
    <Context.Provider value={{ state, patch: (p) => setState((s) => ({ ...s, ...p })), send: send as never }}>
      <Supervisor
        project={project as never}
        controls={controls as never}
        offers={offers as never}
        review={review as never}
        disabled={disabled as never}
        stop={stop as never}
      />
    </Context.Provider>
  )
}

beforeEach(() => {
  localStorage.clear()
  hashBefore = location.hash
  for (const key of Object.keys(mocks)) {
    const value = mocks[key as keyof typeof mocks]
    if (value && typeof value === 'object' && 'mockReset' in value) (value as { mockReset: () => void }).mockReset()
  }
  mocks.wallet.current = { account: 'GACCOUNT' }
  mocks.capabilities.mockResolvedValue('guest-1')
  mocks.ask.mockResolvedValue({
    changes: [{ clip: 1, operation: 'start', value: 1 }],
    clarification: null,
    voiceover: null,
    edition: null,
  })
  mocks.render.mockResolvedValue(new Blob(['wav']))
  mocks.compile.mockReturnValue(nextSession)
  mocks.duck.mockReturnValue(nextSession)
  mocks.arrangeEdition.mockReturnValue(new Uint8Array([1, 1]))
  mocks.decodeMix.mockReturnValue({ tracks: projectSession.tracks, clips: projectSession.clips })
  mocks.editionBlockers.mockReturnValue([])
  mocks.applyPermission.mockImplementation((row: unknown) => ({ ...(row as object), title: 'Private Drums' }))
  mocks.available.mockReturnValue(true)
  mocks.listings.mockResolvedValue([])
  mocks.shortlist.mockReturnValue([option])
  mocks.materialize.mockResolvedValue(projectSession)
  mocks.recheck.mockResolvedValue(undefined)
  mocks.hasDelegateKey.mockResolvedValue(true)
  mocks.isContractAllowed.mockResolvedValue(true)
  mocks.readOnChainBalance.mockResolvedValue(1_000_000_000n)
  mocks.submitDelegatedCheckoutV4.mockResolvedValue({ txHash: 'cc'.repeat(32), ledger: 123 })
  mocks.loadStems.mockResolvedValue([])
  mocks.pendingCheckouts = []
  mocks.quoteMix.mockReturnValue({ due: [], reused: [], single: [], total: 0n, blocked: '', assetSymbol: 'XLM', clips: projectSession.clips })
  URL.createObjectURL = vi.fn(() => 'blob:preview')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  URL.createObjectURL = originalCreateObjectURL
  URL.revokeObjectURL = originalRevokeObjectURL
  location.hash = hashBefore
  vi.restoreAllMocks()
})

describe('Supervisor', () => {
  it('prepares a license locally and waits for an explicit review before creating a draft', async () => {
    const project = makeProject()
    const review = vi.fn()
    render(<Host project={project} review={review} initial={{ options: [option], selected, specs }} />)
    const field = screen.getByLabelText('Message Supervisor')
    fireEvent.change(field, { target: { value: 'License these tracks for me' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(mocks.ask).not.toHaveBeenCalled()
    expect(project.newProject).not.toHaveBeenCalled()
    expect(review).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Build and review licenses' }))
    await waitFor(() => expect(review).toHaveBeenCalledOnce())
    expect(mocks.recheck).toHaveBeenCalledWith([listing()], undefined)
    expect(project.newProject).toHaveBeenCalledOnce()
  })

  it('searches the catalog, renders options, listens, replaces lanes and exits to Studio', async () => {
    const controls = controlsFixture()
    const stop = vi.fn()
    render(<Host controls={controls} stop={stop} />)
    expect(screen.getByLabelText('Message Supervisor')).toBeTruthy()
    mocks.ask.mockResolvedValueOnce({ intent: 'search', reply: 'Looking for drums.', constraints: specs })
    const prompt = document.querySelector<HTMLTextAreaElement>('textarea')!
    fireEvent.change(prompt, { target: { value: '30s drums' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await screen.findByRole('button', { name: /Mix 1/ })
    expect(mocks.capabilities).toHaveBeenCalled()
    expect(mocks.ask).toHaveBeenCalledWith({ prompt: '30s drums', action: 'chat', history: [], preview: '', studioTracks: 0 }, expect.any(AbortSignal), 'guest-1', undefined)
    expect(mocks.shortlist).toHaveBeenCalled()
    expect(mocks.materialize).toHaveBeenCalledWith(option, expect.any(AbortSignal), undefined)
    expect(mocks.render).toHaveBeenCalledWith(projectSession, expect.any(AbortSignal))
    expect(stop).toHaveBeenCalled()
    expect(screen.getByText(/1 test XLM · fees separate/)).toBeTruthy()
    expect(screen.getByText(/Use date unresolved/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Replace lane' }))
    await waitFor(() => expect(mocks.shortlist.mock.calls.length).toBeGreaterThanOrEqual(1))

    mocks.recheck.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Audition in Studio' }))
    await waitFor(() => expect(location.hash).toBe('#studio'))
    expect(mocks.recheck).toHaveBeenCalledWith([listing()], undefined)

    const audio = document.querySelector('audio')!
    fireEvent.play(audio)
    fireEvent.timeUpdate(audio)
    expect(screen.getByLabelText('Supervisor audition')).toBeTruthy()

    mocks.ask.mockResolvedValueOnce({ intent: 'answer', reply: 'Review licenses in Studio.' })
    fireEvent.change(prompt, { target: { value: 'How do I license it?' } })
    fireEvent.keyDown(prompt, { key: 'Enter' })
    await screen.findByText('Review licenses in Studio.')
    expect(mocks.ask.mock.calls.at(-1)?.[0].history[0].text).toBe('30s drums')
    fireEvent.click(screen.getByRole('button', { name: '+ New chat' }))
    expect(screen.queryByText('Review licenses in Studio.')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    fireEvent.click(screen.getByRole('button', { name: '30s drums' }))
    expect(screen.getByText('Review licenses in Studio.')).toBeTruthy()
  })

  it('shows search and constraint errors, retries, allows reference ranking and notes a changed picture', async () => {
    const controls = controlsFixture()
    const send = vi.fn(async () => ({ ok: true }))
    const project = makeProject()
    render(
      <Host
        initial={{ prompt: 'warm', specs, date: '2027-01-01T00:00' }}
        send={send}
        controls={controls}
        project={project}
      />,
    )
    // Reference is available when send exists.
    mocks.shortlist.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Rank reference' }))
    expect(screen.getByRole('button', { name: 'Retry constraints' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry constraints' }))
    await waitFor(() => expect(mocks.shortlist).toHaveBeenCalled())

    // Media suggestion writes into the editing instruction.
    fireEvent.click(screen.getByRole('button', { name: 'Edit current mix' }))
    fireEvent.click(screen.getByRole('button', { name: 'Suggest from media' }))
    expect((document.querySelector('textarea') as HTMLTextAreaElement).value).toContain('media cue')
    fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }))

    mocks.ask.mockRejectedValueOnce(new Error('Luna is busy'))
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await screen.findByText('Luna is busy')

    mocks.ask.mockResolvedValueOnce({ intent: 'search', reply: 'Looking for music.', constraints: specs })
    mocks.shortlist.mockReturnValueOnce([])
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await screen.findByText('Choose a recording to cover the opening.')
  })

  it('previews and applies clip edits, handles voiceover and edition proposals and errors', async () => {
    const project = makeProject()
    const controls = controlsFixture()
    const send = vi.fn(async () => ({ ok: true }))
    const review = vi.fn()
    const offers = [{ stemId: 'stem-1' }]
    const { rerender } = render(
      <Host
        project={project}
        send={send}
        controls={controls}
        offers={offers}
        review={review}
        initial={{ date: '2027-01-01T00:00' }}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit current mix' }))
    expect(screen.getByText('Preview')).toBeTruthy()
    const textarea = document.querySelector<HTMLTextAreaElement>('textarea')!
    fireEvent.change(textarea, { target: { value: 'Move the opening later' } })
    expect(screen.getByRole('button', { name: 'Send clip details and preview' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and preview' }))
    await screen.findByText(/Clip 1 · start 1 s · Same recordings and price/)
    expect(mocks.applyPermission).toHaveBeenCalled()
    expect(mocks.compile).toHaveBeenCalled()
    expect(mocks.recheck).toHaveBeenCalled()
    expect(mocks.render).toHaveBeenCalledTimes(2)
    expect(send).not.toHaveBeenCalled()

    // Playback syncs with the comparison picture.
    const audio = document.querySelector('audio')!
    fireEvent.play(audio)
    fireEvent.pause(audio)
    fireEvent.timeUpdate(audio)

    fireEvent.click(screen.getByRole('button', { name: 'Current' }))
    fireEvent.click(screen.getByRole('button', { name: 'Proposed' }))
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(screen.queryByText(/Same recordings and price/)).toBeNull()

    // Apply preview through the authenticated proposal commit.
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and preview' }))
    await screen.findByRole('button', { name: 'Apply edit' })
    send.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Apply edit' }))
    await waitFor(() => expect(project.commitProposal).toHaveBeenCalledWith(nextSession, expect.any(AbortSignal)))
    expect(send).toHaveBeenCalledWith('', expect.any(AbortSignal), 'session')

    // Agent mode applies directly and produces a summary.
    fireEvent.click(screen.getByLabelText('Agent applies edits immediately'))
    expect(screen.getByText('Agent')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText(/Applied\. Use Studio Undo to restore the mix\./)
    expect(project.commitProposal).toHaveBeenCalledTimes(2)

    // Voiceover proposal.
    mocks.ask.mockResolvedValueOnce({
      changes: [],
      clarification: null,
      voiceover: { start: 0, end: 1, percent: 50 },
      edition: null,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText(/Voiceover · 0–1 s at 50%/)
    expect(mocks.duck).toHaveBeenCalled()

    // Timed edition proposal blocked by permissions.
    mocks.ask.mockResolvedValueOnce({
      changes: [],
      clarification: null,
      voiceover: null,
      edition: { format: 'commercial', start: 0 },
    })
    mocks.editionBlockers.mockReturnValueOnce(['Restricted edit'])
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText(/Restricted edit\. Replace the recording/)
    expect(review).toHaveBeenCalledTimes(0)
    // The permissions CTA appears for permission-related errors.
    mocks.ask.mockRejectedValueOnce(new Error('Signed permission required'))
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText('Signed permission required')
    fireEvent.click(screen.getByRole('button', { name: 'Review permissions' }))
    expect(review).toHaveBeenCalledOnce()

    // Accepted edition applies a decoded session.
    mocks.ask.mockResolvedValueOnce({
      changes: [],
      clarification: null,
      voiceover: null,
      edition: { format: 'social', start: 0 },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText(/social · 0 s start · 1 s · Draft only/)
    expect(mocks.arrangeEdition).toHaveBeenCalled()
    expect(mocks.decodeMix).toHaveBeenCalled()

    // Voiceover outside the mix.
    mocks.ask.mockResolvedValueOnce({
      changes: [],
      clarification: null,
      voiceover: { start: 0, end: 99, percent: 50 },
      edition: null,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText('Choose a passage inside the mix.')

    // Clarification and invalid combinations.
    mocks.ask.mockResolvedValueOnce({ changes: [], clarification: 'Be more specific', voiceover: null, edition: null })
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText('Be more specific')
    mocks.ask.mockResolvedValueOnce({ changes: [], clarification: null, voiceover: null, edition: null })
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText('Specify a clip and a time or level, a voiceover range or a timed edition.')

    // Authentication rejection.
    send.mockResolvedValueOnce({ ok: false })
    mocks.ask.mockResolvedValueOnce({
      changes: [{ clip: 1, operation: 'start', value: 2 }],
      clarification: null,
      voiceover: null,
      edition: null,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText('Reconnect your wallet and request a new proposal.')

    // Permission needs a use date.
    mocks.available.mockReturnValueOnce(false)
    mocks.ask.mockResolvedValueOnce({
      changes: [{ clip: 1, operation: 'start', value: 2 }],
      clarification: null,
      voiceover: null,
      edition: null,
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send clip details and apply' }))
    await screen.findByText(/needs permission for this use date\./)

    // Picture changes invalidate an open comparison and clear editing.
    fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }))
    expect(screen.getByLabelText('Message Supervisor')).toBeTruthy()
    rerender(<Host project={project} send={send} controls={controls} />)
    expect(screen.getByLabelText('Message Supervisor')).toBeTruthy()
  })

  it('renders empty editing states, builds new mixes, closes on disabled and handles missing picture controls', async () => {
    const controls = controlsFixture()
    const send = vi.fn(async () => ({ ok: true }))
    const project = makeProject()
    render(<Host project={project} controls={controls} send={send} initial={{ options: [option], selected }} />)
    expect(screen.getByText(/Build saves a new project/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Build this mix' }))
    await waitFor(() => expect(project.newProject).toHaveBeenCalledWith(
      projectSession,
      'Drums',
      undefined,
      expect.any(AbortSignal),
    ))
    expect(location.hash).toBe('#studio')
    fireEvent.click(screen.getByRole('button', { name: 'Edit current mix' }))
    expect(screen.getByText(/Picture cues and artwork/)).toBeTruthy()
    expect(screen.getByTestId('advice')).toBeTruthy()

    // Missing wallet send in edit mode.
    cleanup()
    render(<Host project={project} controls={controls} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit current mix' }))
    expect(screen.getByText('Connect a wallet and sync the workspace to propose edits.')).toBeTruthy()

    // No clips or missing listing in project.
    cleanup()
    const emptyProject = makeProject({ session: { sources: [], tracks: [], clips: [] } })
    render(<Host project={emptyProject} send={send} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit current mix' }))
    expect(screen.getByText('Open a mix of catalog recordings to propose edits.')).toBeTruthy()

    // Supervisor returns null outside a provider.
    cleanup()
    const { container } = render(<Supervisor />)
    expect(container.textContent).toBe('')

    // Missing picture controls still supports selected preview and no video.
    cleanup()
    render(<Host initial={{ options: [option], selected }} />)
    expect(screen.queryByText('Picture cues and artwork')).toBeNull()
    expect(screen.getByRole('button', { name: 'Audition in Studio' })).toBeTruthy()

    // Disabled editing still renders the composer and disables actions.
    cleanup()
    render(<Host project={project} disabled send={send} controls={controls} />)
    fireEvent.click(screen.getByRole('button', { name: 'Edit current mix' }))
    expect(screen.getByRole('button', { name: 'Send clip details and preview' })).toBeTruthy()
  })

  it('hides the prompt form and shows plain copy when Supervisor is disabled', async () => {
    const err = new Error('Configure AI_BASE_URL, AI_API_KEY and AI_MODEL (gpt-6-luna) on the workspace service.')
    err.name = 'SupervisorDisabledError'
    mocks.capabilities.mockRejectedValueOnce(err)
    render(<Host />)
    await screen.findByText('Supervisor is not available right now. You can keep browsing the catalog and mixing in Studio.')
    expect(document.querySelector('textarea')).toBeNull()
    expect(screen.queryByText(/AI_BASE_URL|AI_API_KEY|AI_MODEL|gpt-6-luna|CheapKeyAI/)).toBeNull()

    mocks.capabilities.mockResolvedValueOnce('guest-2')
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(document.querySelector('textarea')).not.toBeNull())
  })

  it('displays agent session controls, quarantine findings drawer, and human approval escalation modal', async () => {
    const review = vi.fn()
    const quarantine = new QuarantinedDeliverableError({
      message: 'Deliverable failed offline verification.',
      procurementId: '11111111-1111-4111-8111-111111111111',
      overall: 'fail',
      exitCode: 1,
      findings: [
        { check: 'audio', code: 'PCM_MISMATCH', status: 'fail', detail: 'Audio bytes do not match signed recipe.' },
      ],
      verificationReport: {
        schema: 'stemproof/review/2',
        overall: 'fail',
        checks: [
          { check: 'audio', code: 'PCM_MISMATCH', status: 'fail', detail: 'Audio bytes do not match signed recipe.' },
        ],
      },
      txHash: 'aa'.repeat(32),
    })

    const { rerender } = render(
      <Host
        review={review}
        initial={{ open: true }}
      />,
    )
    // Without a delegate configured, agent controls show clear disabled guidance.
    expect(screen.getByText('x402 Agent session')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Agent budget' }))
    expect(screen.getByText('No delegate')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Configure delegate' })).toBeTruthy()

    // Quarantine detail drawer shows stemproof/review/2 findings and actions.
    cleanup()
    const QuarantineHost = () => {
      const [state, setState] = useState({
        open: true,
        prompt: '',
        guest: '',
        date: '',
        options: [] as import('./selection').Option[],
        position: 0,
      })
      return (
        <Context.Provider value={{ state, patch: (p) => setState((s) => ({ ...s, ...p })), send: undefined }}>
          <Supervisor initialQuarantine={quarantine} review={review} />
        </Context.Provider>
      )
    }
    render(<QuarantineHost />)
    expect(screen.getByText('Quarantine detail · stemproof/review/2')).toBeTruthy()
    expect(screen.getByText('PCM_MISMATCH')).toBeTruthy()
    expect(screen.getByText('Fail · Exit 1')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Hold in quarantine' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Request replacement' })).toBeTruthy()

    // Human approval escalation modal halts with zero spend and hands off to manual review.
    cleanup()
    const escalation = new HumanApprovalRequiredError({
      reason: 'private_offer',
      message: 'Private negotiated offers require explicit human approval.',
      stemId: 'Private Strings',
      amountUnits: '50000000',
      remainingCapUnits: '150000000',
      payee: 'GPAYEE123',
      requiredRightsMask: 1,
      privateOffer: true,
      zeroSpend: true,
    })
    const EscalationHost = () => {
      const [state, setState] = useState({
        open: true,
        prompt: '',
        guest: '',
        date: '',
        options: [] as import('./selection').Option[],
        position: 0,
      })
      const [openEsc, setOpenEsc] = useState<HumanApprovalRequiredError | null>(escalation)
      return (
        <Context.Provider value={{ state, patch: (p) => setState((s) => ({ ...s, ...p })), send: undefined }}>
          <Supervisor initialEscalation={openEsc} review={review} />
          <button type="button" onClick={() => setOpenEsc(null)}>clear</button>
        </Context.Provider>
      )
    }
    render(<EscalationHost />)
    expect(screen.getByText('Human approval required (409)')).toBeTruthy()
    expect(screen.getByText('Zero spend executed')).toBeTruthy()
    expect(screen.getByText('Private Strings')).toBeTruthy()
    expect(screen.getByText('5 XLM')).toBeTruthy()
    expect(screen.getByText('15 XLM')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Review and sign manually' }))
    await waitFor(() => expect(location.hash).toBe('#campaigns'))
    const stored = JSON.parse(sessionStorage.getItem('stemproof.manualReview') ?? 'null')
    expect(stored).toMatchObject({
      reason: 'private_offer',
      stemId: 'Private Strings',
      amountUnits: '50000000',
      payee: 'GPAYEE123',
      requiredRightsMask: 1,
      privateOffer: true,
    })
    void rerender
  })

  it('waits for authenticated agentFetch and auto-reconciles a 404 delegate UUID without manual clicks', async () => {
    const smartAccount = 'CCRGUYY6FA56RVCBSUTWH4OK6XKAQJT733FQAMELETLDBGF3XEOTRS4G'
    const localId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    const serverId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
    const delegatePubkey = 'ac'.repeat(32)

    await db.agentSessions.clear().catch(() => {})
    await db.agentSessions.put({
      sessionId: localId,
      networkId: TESTNET.networkId,
      smartAccount,
      delegateId: localId,
      delegatePubkey,
      maxPerOrder: '100000000',
      remainingCap: '150000000',
      requiredRightsMask: 1,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      active: true,
      createdAt: new Date().toISOString(),
    })

    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async () => new Response('{}', { status: 404 })) as typeof fetch

    const calls: string[] = []
    const authedFetch = async (url: string) => {
      calls.push(url)
      if (url.includes(`/api/v4/smart-accounts/${smartAccount}`)) {
        return new Response(
          JSON.stringify({
            contractId: smartAccount,
            delegates: [{ id: serverId, delegatePubkey, revokedAt: null, active: true }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      if (url.includes(localId)) {
        return new Response(JSON.stringify({ error: 'Delegate not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        })
      }
      if (url.includes(`/budget/${smartAccount}/${serverId}`)) {
        return new Response(
          JSON.stringify({
            smartAccount,
            delegateId: serverId,
            asset: TESTNET.nativeSac,
            assetSymbol: 'XLM',
            spentUnits: '20000000',
            remainingCapUnits: '130000000',
            effectiveCapUnits: '150000000',
            effectiveMaxPerOrderUnits: '100000000',
            requiredRightsMask: 1,
            humanApprovalRequiredForPrivate: true,
            paused: false,
            pausedAt: null,
            active: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        )
      }
      return new Response(JSON.stringify({ procurements: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }

    try {
      const { rerender } = render(<AgentControls agentFetch={undefined} />)
      await screen.findByText('Connecting wallet session to sync live agent budget…')
      expect(calls).toHaveLength(0)

      rerender(<AgentControls agentFetch={authedFetch} />)
      await waitFor(() => {
        expect(screen.getByTestId('agent-remaining-budget').textContent).toContain('13 XLM')
      })
      expect(screen.queryByText(/offline/i)).toBeNull()
      expect(calls.some((u) => u.includes(serverId))).toBe(true)
      const persisted = await db.agentSessions.get(serverId)
      expect(persisted?.remainingCap).toBe('130000000')
    } finally {
      globalThis.fetch = originalFetch
      await db.agentSessions.clear().catch(() => {})
    }
  })

  it('covers starter prompts, history delete, intent routing, cancel, and agent purchase flow', async () => {
    const origConfirm = window.confirm
    const confirmSpy = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true)
    window.confirm = confirmSpy
    try {
    const authedFetch = vi.fn(async (url: string) => {
      if (url.includes('/offerings')) {
        return new Response(JSON.stringify({
          checkoutContract: 'C1',
          epoch: 'e1',
          offerings: [{
            id: 'stem-1',
            title: 'Drums',
            artistName: 'Mira',
      grant: {
        networkId: 'n',
        checkout: 'c',
        nativeSac: TESTNET.nativeSac,
        asset: TESTNET.nativeSac,
        source: 'src',
        musician: 'm',
        payee: 'other',
        minPrice: '10000000',
        allowedFlags: 895,
        validFrom: '1700000000',
        validUntil: '2100000000',
        agreementDigest: 'd',
      },
            grantSignature: 'sig',
          }],
        }), { status: 200 })
      }
      if (url.includes('/budget/')) {
        return new Response(JSON.stringify({
          smartAccount: 'CCRGUYY6FA56RVCBSUTWH4OK6XKAQJT733FQAMELETLDBGF3XEOTRS4G',
          delegateId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          asset: TESTNET.nativeSac,
          assetSymbol: 'XLM',
          spentUnits: '0',
          remainingCapUnits: '150000000',
          effectiveCapUnits: '150000000',
          effectiveMaxPerOrderUnits: '100000000',
          requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true,
          paused: false,
          pausedAt: null,
          active: true,
        }), { status: 200 })
      }
      return new Response(JSON.stringify({ procurements: [] }), { status: 200 })
    })

    const saId = 'CCRGUYY6FA56RVCBSUTWH4OK6XKAQJT733FQAMELETLDBGF3XEOTRS4G'
    const delId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    await db.agentSessions.clear()
    await db.smartAccounts.clear()
    await db.agentMixes.clear()
    await db.smartAccounts.put({
      contractId: saId,
      networkId: TESTNET.networkId,
      ownerWallet: 'GACCOUNT',
      campaignId: '11'.repeat(32),
      credentialId: 'c1',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: TESTNET.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '150000000',
      spent: '0',
      maxPerOrder: '100000000',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      status: 'active',
      delegates: [],
      createdAt: new Date().toISOString(),
    })
    await db.agentSessions.put({
      sessionId: delId,
      networkId: TESTNET.networkId,
      smartAccount: saId,
      delegateId: delId,
      delegatePubkey: 'bb'.repeat(32),
      maxPerOrder: '100000000',
      remainingCap: '150000000',
      requiredRightsMask: 1,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      active: true,
      createdAt: new Date().toISOString(),
    })

    const project = makeProject()
    const review = vi.fn()
    const seededRow = listing('stem-1', {
      seeded: true,
      title: 'Drums',
      artistName: 'Mira',
      grant: {
        ...(listing('stem-1') as { grant: Record<string, unknown> }).grant,
        nativeSac: TESTNET.nativeSac,
        asset: TESTNET.nativeSac,
      },
    })
    const seededOpt = { ...option, rows: [seededRow] }
    const seededSel = { ...selected, option: seededOpt }

    // 1. Starter prompt -> intent: license without selected -> Review Studio licenses
    const StarterHost = () => {
      const [state, setState] = useState({
        open: true, prompt: '', guest: '', date: '',
        options: [] as import('./selection').Option[],
        position: 0,
      })
      return (
        <Context.Provider value={{ state, patch: (p) => setState((s) => ({ ...s, ...p })), send: vi.fn(async () => ({ ok: true })) as never, agentPay: authedFetch }}>
          <Supervisor project={project as never} review={review} />
        </Context.Provider>
      )
    }
    mocks.ask.mockResolvedValueOnce({ intent: 'license', reply: 'Open review.' })
    render(<StarterHost />)
    fireEvent.click(screen.getByRole('button', { name: 'How do I verify a WAV?' }))
    await screen.findByRole('button', { name: 'Review Studio licenses' })
    fireEvent.click(screen.getByRole('button', { name: 'Review Studio licenses' }))
    expect(review).toHaveBeenCalled()

    // History delete cancel then confirm
    fireEvent.click(screen.getByRole('button', { name: 'History' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(confirmSpy).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(confirmSpy).toHaveBeenCalledTimes(2)

    // 2. intent: edit routes to Edit current mix
    mocks.ask.mockResolvedValueOnce({ intent: 'edit', reply: 'Ready.' })
    fireEvent.change(screen.getByLabelText('Message Supervisor'), { target: { value: 'make it louder' } })
    fireEvent.keyDown(screen.getByLabelText('Message Supervisor'), { key: 'Enter' })
    await screen.findByText(/Choose Edit current mix/i)

    // 3. Agent checkout validation errors & save mix to Library
    cleanup()
    const BuyHost = () => {
      const [state, setState] = useState<{
        open: boolean
        prompt: string
        guest: string
        date: string
        options: import('./selection').Option[]
        selected?: { option: import('./selection').Option; session: Session; wav: Blob } | undefined
        position: number
      }>({
        open: true, prompt: '', guest: '', date: '',
        options: [seededOpt] as import('./selection').Option[],
        selected: seededSel as { option: import('./selection').Option; session: Session; wav: Blob },
        position: 0,
      })
      return (
        <Context.Provider value={{ state, patch: (p) => setState((s) => ({ ...s, ...p })), send: vi.fn(async () => ({ ok: true })) as never, agentPay: authedFetch }}>
          <Supervisor project={project as never} review={review} />
        </Context.Provider>
      )
    }
    render(<BuyHost />)
    const saveBtn = await screen.findByRole('button', { name: /Save mix to Library/i })
    fireEvent.click(saveBtn)
    await waitFor(() => expect(location.hash).toBe('#library'))

    // Now test quote with due stem -> no browser signer key -> older allowlist
    cleanup()
    location.hash = ''
    mocks.quoteMix.mockReturnValue({ due: [seededRow], reused: ['Bass'], single: ['Keys'], total: 10000000n, blocked: '', assetSymbol: 'XLM', clips: projectSession.clips })
    mocks.hasDelegateKey.mockResolvedValue(false)
    render(<BuyHost />)
    // Session refresh can replace the button between attempts.
    const buy = async () => {
      const button = await waitFor(() => {
        const current = screen.getByRole<HTMLButtonElement>('button', { name: /Buy with agent budget/i })
        expect(current.disabled).toBe(false)
        return current
      })
      fireEvent.click(button)
    }
    await buy()
    expect(await screen.findByText(/No browser signing key/i)).toBeTruthy()

    mocks.hasDelegateKey.mockResolvedValue(true)
    mocks.isContractAllowed.mockResolvedValueOnce(false)
    await buy()
    expect(await screen.findByText(/older checkout allowlist/i)).toBeTruthy()

    // Zero smart account balance aborts before issuing an HTTP 402 challenge
    mocks.readOnChainBalance.mockResolvedValueOnce(0n)
    const callsBeforeZero = authedFetch.mock.calls.length
    await buy()
    expect(await screen.findByText(/Smart account balance is 0 XLM/i)).toBeTruthy()
    expect(
      authedFetch.mock.calls.slice(callsBeforeZero).some(([url]) => String(url).includes('/procure')),
    ).toBe(false)

    // No matching offering
    authedFetch.mockResolvedValueOnce(new Response(JSON.stringify({ offerings: [] }), { status: 200 }))
    await buy()
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy())

    // Full happy-path delegated x402 purchase (402 -> settle -> 200 approved -> #library)
    location.hash = ''
    const challenge = {
      networkId: TESTNET.networkId,
      epoch: (await import('../../../../packages/stellar/src/deployment')).CATALOG.epoch,
      checkout: (await import('../../../../packages/stellar/src/deployment')).CATALOG.checkout,
      asset: TESTNET.nativeSac,
      amountUnits: '10000000',
      payee: 'other',
      requiredRightsMask: 895,
      orderDigest: '11'.repeat(32),
      items: [{ source: 'src', price: '10000000', payee: 'other' }],
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      idempotencyKey: 'sv-' + '11'.repeat(12),
    }
    authedFetch.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.includes('/offerings')) {
        return new Response(JSON.stringify({
          checkoutContract: challenge.checkout,
          epoch: challenge.epoch,
          offerings: [{
            id: 'stem-1',
            title: 'Drums',
            artistName: 'Mira',
            grant: {
              source: 'src', minPrice: '10000000', asset: TESTNET.nativeSac, nativeSac: TESTNET.nativeSac,
              musician: 'm', payee: 'other', allowedFlags: 895,
              validFrom: '1700000000', validUntil: '2100000000', agreementDigest: 'd',
            },
            grantSignature: 'sig',
          }],
        }), { status: 200 })
      }
      if (url.includes('/procure')) {
        const hdrs = init?.headers as Record<string, string> | undefined
        if (hdrs?.['X-Payment-Proof']) {
          return new Response(JSON.stringify({
            procurementId: 'p-ok', state: 'approved', overall: 'pass', exitCode: 0,
            txHash: 'cc'.repeat(32), remainingCapUnits: '140000000',
            verificationReport: { schema: 'stemproof/review/2', overall: 'pass' },
          }), { status: 200 })
        }
        return new Response(JSON.stringify({ state: 'challenged' }), {
          status: 402,
          headers: { 'X-Payment-Protocol': 'x402-stellar/1', 'X-Payment-Challenge': JSON.stringify(challenge) },
        })
      }
      if (url.includes('/budget/')) {
        return new Response(JSON.stringify({
          smartAccount: saId, delegateId: delId, asset: TESTNET.nativeSac, assetSymbol: 'XLM',
          spentUnits: '0', remainingCapUnits: '150000000', effectiveCapUnits: '150000000',
          effectiveMaxPerOrderUnits: '100000000', requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true, paused: false, pausedAt: null, active: true,
        }), { status: 200 })
      }
      return new Response(JSON.stringify({ procurements: [] }), { status: 200 })
    })
    mocks.submitDelegatedCheckoutV4.mockImplementationOnce(async (_wallet: unknown, params: { journal?: { register: (h: string) => Promise<void>; beforeSend: (h: string) => Promise<void>; rejected: (h: string) => Promise<void> } }) => {
      const txHash = 'cc'.repeat(32)
      await params.journal?.beforeSend(txHash)
      await params.journal?.register(txHash)
      await params.journal?.rejected(txHash)
      return { txHash, ledger: 42 }
    })
    await buy()
    await waitFor(() => expect(mocks.submitDelegatedCheckoutV4).toHaveBeenCalled())
    expect(mocks.registerPayment).toHaveBeenCalled()
    await waitFor(() => expect(location.hash).toBe('#library'))

    // Active unpaid checkout blocks Buy button and lets user cancel inline
    cleanup()
    mocks.pendingCheckouts = [{
      procurementId: '10094197-d9fd-4bd4-a8ef-8fa48600189d',
      smartAccount: saId,
      delegateId: delId,
      stemId: 'Drums',
      asset: TESTNET.nativeSac,
      assetSymbol: 'XLM',
      amountUnits: '10000000',
      sources: ['src'],
      expiresAt: new Date(Date.now() + 600_000).toISOString(),
      createdAt: new Date().toISOString(),
    }]
    authedFetch.mockImplementation(async (url: string) => {
      if (url.includes('/decision')) {
        mocks.pendingCheckouts = []
        return new Response(JSON.stringify({ state: 'refused', resolutionNote: 'Canceled unpaid checkout in Supervisor' }), { status: 200 })
      }
      if (url.includes('/budget/')) {
        return new Response(JSON.stringify({
          smartAccount: saId, delegateId: delId, asset: TESTNET.nativeSac, assetSymbol: 'XLM',
          spentUnits: '0', remainingCapUnits: '150000000', effectiveCapUnits: '150000000',
          effectiveMaxPerOrderUnits: '100000000', requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true, paused: false, pausedAt: null, active: true,
        }), { status: 200 })
      }
      return new Response(JSON.stringify({ procurements: [] }), { status: 200 })
    })
    render(<BuyHost />)
    expect(await screen.findByText(/Unpaid checkout open/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Buy with agent budget/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel checkout' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Buy with agent budget/i })).toBeTruthy())

    // loadStems error alert
    cleanup()
    mocks.loadStems.mockRejectedValueOnce(new Error('lib down'))
    render(<BuyHost />)
    expect(await screen.findByText(/Could not check purchases/i)).toBeTruthy()

    // Click Mix 1 option button and Search again after a search message
    const mixBtn = await screen.findByRole('button', { name: /Mix 1/i })
    fireEvent.click(mixBtn)
    await waitFor(() => expect(mocks.materialize).toHaveBeenCalled())

    // Cleanup DB
    await db.agentSessions.clear()
    await db.smartAccounts.clear()
    await db.agentMixes.clear()
    } finally {
      window.confirm = origConfirm
    }
  })

  it('labels USDC stems as USDC and blocks agent purchase on an XLM smart account', async () => {
    const saId = 'CCRGUYY6FA56RVCBSUTWH4OK6XKAQJT733FQAMELETLDBGF3XEOTRS4G'
    const delId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    await db.agentSessions.clear()
    await db.smartAccounts.clear()
    await db.smartAccounts.put({
      contractId: saId,
      networkId: TESTNET.networkId,
      ownerWallet: 'GACCOUNT',
      campaignId: '11'.repeat(32),
      credentialId: 'c1',
      rootPubkeyHex: '04' + 'ab'.repeat(64),
      asset: TESTNET.nativeSac,
      assetSymbol: 'XLM',
      budgetCap: '150000000',
      spent: '0',
      maxPerOrder: '100000000',
      allowedContracts: [],
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      status: 'active',
      delegates: [],
      createdAt: new Date().toISOString(),
    })
    await db.agentSessions.put({
      sessionId: delId,
      networkId: TESTNET.networkId,
      smartAccount: saId,
      delegateId: delId,
      delegatePubkey: 'bb'.repeat(32),
      maxPerOrder: '100000000',
      remainingCap: '150000000',
      requiredRightsMask: 1,
      expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
      active: true,
      createdAt: new Date().toISOString(),
    })

    const baseGrant = (listing('u1') as { grant: Record<string, unknown> }).grant
    const usdcRows = [
      listing('u1', {
        title: 'Quartz Pulse',
        artistName: 'Tessa',
        seeded: true,
        tags: ['Pack: Clearline', 'drums', 'house', 'usdc'],
        grant: {
          ...baseGrant,
          asset: TESTNET_USDC.contractId,
          minPrice: '1000000',
          source: '1'.repeat(64),
        },
      }),
      listing('u2', {
        title: 'Copper Sub',
        artistName: 'Omar',
        seeded: true,
        tags: ['Pack: Clearline', 'bass', 'house', 'usdc'],
        grant: {
          ...baseGrant,
          asset: TESTNET_USDC.contractId,
          minPrice: '1500000',
          source: '2'.repeat(64),
        },
      }),
      listing('u3', {
        title: 'Prism Chords',
        artistName: 'Linh',
        seeded: true,
        tags: ['Pack: Clearline', 'keys', 'house', 'usdc'],
        grant: {
          ...baseGrant,
          asset: TESTNET_USDC.contractId,
          minPrice: '2000000',
          source: '3'.repeat(64),
        },
      }),
    ]
    const usdcOption = { rows: usdcRows, clips: projectSession.clips, price: 4500000n, score: 1 }
    mocks.shortlist.mockReturnValueOnce([usdcOption])
    mocks.ask.mockResolvedValueOnce({
      intent: 'search',
      reply: 'Found Clearline stems.',
      constraints: { ...specs, asset: 'USDC' },
    })
    mocks.quoteMix.mockReturnValue({
      due: usdcRows,
      reused: [],
      single: [],
      total: 4500000n,
      assetSymbol: 'USDC',
      blocked: 'Quartz Pulse is priced in USDC, but this agent account uses XLM. Use Build and review licenses instead.',
      clips: projectSession.clips,
    })

    const authedFetch = vi.fn(async (url: string) => {
      if (url.includes('/budget/')) {
        return new Response(JSON.stringify({
          smartAccount: saId, delegateId: delId, asset: TESTNET.nativeSac, assetSymbol: 'XLM',
          spentUnits: '0', remainingCapUnits: '150000000', effectiveCapUnits: '150000000',
          effectiveMaxPerOrderUnits: '100000000', requiredRightsMask: 1,
          humanApprovalRequiredForPrivate: true, paused: false, pausedAt: null, active: true,
        }), { status: 200 })
      }
      if (url.includes('/library')) {
        return new Response(JSON.stringify({ stems: [] }), { status: 200 })
      }
      return new Response(JSON.stringify({ procurements: [] }), { status: 200 })
    })

    const UsdcHost = () => {
      const [state, setState] = useState({
        open: true, prompt: '', guest: '', date: '',
        options: [] as import('./selection').Option[],
        position: 0,
      })
      return (
        <Context.Provider value={{ state, patch: (p) => setState((s) => ({ ...s, ...p })), send: vi.fn(async () => ({ ok: true })) as never, agentPay: authedFetch }}>
          <Supervisor project={makeProject() as never} />
        </Context.Provider>
      )
    }

    render(<UsdcHost />)
    fireEvent.change(screen.getByLabelText('Message Supervisor'), { target: { value: 'Find a cheap USDC stem' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await screen.findByRole('button', { name: 'Mix 1 · 0.45 USDC' })
    expect(screen.getByText(/First preview · Quartz Pulse, Copper Sub, Prism Chords · 0\.45 test USDC/)).toBeTruthy()
    expect(screen.getByText(/0\.45 test USDC · fees separate/)).toBeTruthy()
    await screen.findByText(/Quartz Pulse is priced in USDC, but this agent account uses XLM/)
    expect(screen.queryByRole('button', { name: /Buy with agent budget/i })).toBeNull()
    expect(screen.queryByText(/0\.45 test XLM|0\.45 XLM/)).toBeNull()
    expect(mocks.quoteMix).toHaveBeenCalledWith(
      usdcRows,
      projectSession,
      [],
      saId,
      expect.objectContaining({ account: 'GACCOUNT', accountAssetSymbol: 'XLM' }),
    )

    await db.agentSessions.clear()
    await db.smartAccounts.clear()
  })

  it('notes explicitly named USDC stems excluded by an XLM currency search and appends the note when no XLM option fits', async () => {
    const baseGrant = (listing('x1') as { grant: Record<string, unknown> }).grant
    const xlmRow = listing('x1', {
      title: 'Switch On',
      artistName: 'Maya',
      genre: 'Sonic branding',
      tags: ['Pack: Signal', 'pop'],
      grant: { ...baseGrant, minPrice: '10000000', source: '6'.repeat(64) },
    })
    const usdcRow = listing('u1', {
      title: 'Quartz Pulse',
      artistName: 'Tessa',
      genre: 'House',
      tags: ['Pack: Clearline', 'drums', 'house', 'usdc'],
      grant: { ...baseGrant, asset: TESTNET_USDC.contractId, minPrice: '1000000', source: '7'.repeat(64) },
    })
    mocks.listings.mockResolvedValue([xlmRow, usdcRow])
    mocks.shortlist.mockReturnValueOnce([{ rows: [xlmRow], clips: projectSession.clips, price: 10000000n, score: 1 }])
    mocks.ask.mockResolvedValueOnce({
      intent: 'search',
      reply: 'Checking XLM matches under 1 XLM.',
      constraints: { ...specs, asset: 'XLM', maxXlm: '1', preferences: ['short', 'house'] },
    })
    render(<Host project={makeProject()} />)
    fireEvent.change(screen.getByLabelText('Message Supervisor'), {
      target: { value: 'Find Quartz Pulse or short house stems under 1 XLM' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

    await screen.findByText(/First preview · Switch On · 1 test XLM/)
    expect(
      screen.getAllByText(/Excluded by XLM filter · Quartz Pulse \(0\.1 test USDC\) is priced in USDC\./).length,
    ).toBeGreaterThanOrEqual(2)

    fireEvent.click(screen.getByRole('button', { name: '+ New chat' }))
    expect(screen.queryByRole('status')).toBeNull()

    mocks.shortlist.mockImplementationOnce(() => {
      throw Error('No compatible recording priced in XLM.')
    })
    mocks.ask.mockResolvedValueOnce({
      intent: 'search',
      reply: 'Checking Quartz Pulse in XLM.',
      constraints: { ...specs, asset: 'XLM', maxXlm: '1', preferences: ['Quartz Pulse'] },
    })
    fireEvent.change(screen.getByLabelText('Message Supervisor'), {
      target: { value: 'Find Quartz Pulse under 1 XLM' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
    await screen.findByText(/No compatible recording priced in XLM\. Excluded by XLM filter · Quartz Pulse \(0\.1 test USDC\) is priced in USDC\./)
  })
})
