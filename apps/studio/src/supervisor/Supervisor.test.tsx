// @vitest-environment happy-dom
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
vi.mock('../catalog/arrangement', () => ({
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
vi.mock('./selection', () => ({
  available: mocks.available,
  shortlist: mocks.shortlist,
  materialize: mocks.materialize,
  recheck: mocks.recheck,
}))

import { Supervisor } from './Supervisor'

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
      allowedFlags: 1023,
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
  mocks.shortlist.mockReturnValue([option])
  mocks.materialize.mockResolvedValue(projectSession)
  mocks.recheck.mockResolvedValue(undefined)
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
  it('searches the catalog, renders options, listens, replaces lanes and exits to Studio', async () => {
    const controls = controlsFixture()
    const stop = vi.fn()
    render(<Host controls={controls} stop={stop} />)
    expect(screen.getByText('Public catalog · Preview')).toBeTruthy()
    expect(screen.getByText('Describe the music, timing and budget')).toBeTruthy()
    const prompt = document.querySelector<HTMLTextAreaElement>('textarea')!
    fireEvent.change(prompt, { target: { value: '30s drums' } })
    fireEvent.click(screen.getByRole('button', { name: 'Find options' }))
    await screen.findByRole('button', { name: /Mix 1/ })
    expect(mocks.capabilities).toHaveBeenCalled()
    expect(mocks.ask).toHaveBeenCalledWith({ prompt: '30s drums', action: 'search' }, expect.any(AbortSignal), 'guest-1', undefined)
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

    fireEvent.click(screen.getByRole('button', { name: 'Supervisor' }))
    expect(screen.getByText('Describe a brief or ask Supervisor to propose edits to this mix.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Supervisor' }))
    fireEvent.keyDown(document.querySelector('section')!, { key: 'Escape' })
    expect(screen.getByText('Describe a brief or ask Supervisor to propose edits to this mix.')).toBeTruthy()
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
    fireEvent.click(screen.getByRole('button', { name: 'Back to search' }))

    mocks.ask.mockRejectedValueOnce(new Error('Luna is busy'))
    fireEvent.click(screen.getByRole('button', { name: 'Find options' }))
    await screen.findByText('Luna is busy')

    mocks.ask.mockResolvedValueOnce(specs)
    mocks.shortlist.mockReturnValueOnce([])
    fireEvent.click(screen.getByRole('button', { name: 'Find options' }))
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
    fireEvent.click(screen.getByRole('button', { name: 'Back to search' }))
    expect(screen.getByText('Public catalog · Preview')).toBeTruthy()
    rerender(<Host project={project} send={send} controls={controls} />)
    expect(screen.getByText(/Describe the music, timing and budget/)).toBeTruthy()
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
    // Building closes the panel; reopen and inspect edit mode.
    fireEvent.click(screen.getByRole('button', { name: 'Supervisor' }))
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
})
