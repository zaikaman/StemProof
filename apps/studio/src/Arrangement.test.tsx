// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  importRecording: vi.fn(),
  pack: vi.fn(() => ({ recipe: new ArrayBuffer(4), packed: new ArrayBuffer(4) })),
  channel: vi.fn(() => ({ label: 'Lane' })),
  loadWasmModule: vi.fn(async () => ({ module: true })),
  controls: {
    picture: { url: 'blob:picture', frames: 96000, markers: [] },
    video: { current: null },
    report: vi.fn(),
    open: vi.fn(),
    message: 'Picture status',
  },
  workers: [] as Array<{
    postMessage: ReturnType<typeof vi.fn>
    terminate: ReturnType<typeof vi.fn>
    onmessage: ((e: { data: { wav?: Uint8Array; error?: string } }) => void) | null
    onerror: (() => void) | null
  }>,
  project: null as Record<string, unknown> | null,
  market: vi.fn(),
}))

vi.mock('./timeline/Picture', () => ({
  Monitor: ({
    update,
    session,
  }: {
    update: (next: unknown) => void
    session: { tracks: unknown[] }
  }) => (
    <div>
      Monitor
      <button onClick={() => update({ ...session, tracks: [...session.tracks, { label: 'Extra' }] })}>
        Update monitor
      </button>
    </div>
  ),
  Filmstrip: ({ jump }: { jump: (frame: number) => void }) => (
    <button onClick={() => jump(48000)}>Jump filmstrip</button>
  ),
  usePicture: () => mocks.controls,
}))
vi.mock('./timeline/ProjectShelf', () => ({ useProject: () => mocks.project }))
vi.mock('./timeline/ReelDeck', () => ({ ReelDeck: () => <div>ReelDeck</div> }))
vi.mock('./timeline/MixTransport', () => ({ Transport: () => <div>Transport</div> }))
vi.mock('./timeline/ArrangementLane', () => ({
  seconds: (frames: number) => frames / 48000,
  ArrangementLane: (props: {
    copy: () => void
    paste?: () => void
    toggleSolo: () => void
    repeat: (clip: unknown, layer: boolean) => void
    remove: (index: number) => void
    change: (patch: unknown) => void
  }) => (
    <div data-testid="lane">
      <button onClick={props.copy}>Copy clip</button>
      {props.paste && <button onClick={props.paste}>Paste clip</button>}
      <button onClick={props.toggleSolo}>Toggle solo</button>
      <button onClick={() => props.repeat({ source: 0, track: 0, from: 0, to: 100, start: 300 }, false)}>
        Repeat clip
      </button>
      <button onClick={() => props.remove(0)}>Remove clip</button>
      <button onClick={() => props.change({ label: 'Changed lane' })}>Change lane</button>
    </div>
  ),
}))
vi.mock('./audio/arrange', () => ({
  channel: mocks.channel,
  duration: () => 48000,
  importRecording: mocks.importRecording,
  getLimits: () => ({ frames: 5_760_000, bytes: 134_217_728, sources: 16, tracks: 16, clips: 32, unity: 1, pan: 1 }),
  pack: mocks.pack,
}))
vi.mock('./audio/arrangeWorker?worker&inline', () => ({
  default: class {
    onmessage = null
    onerror = null
    postMessage = vi.fn()
    terminate = vi.fn()
    constructor() {
      mocks.workers.push(this as never)
    }
  },
}))
vi.mock('@stemproof/wasm-source', () => ({ loadWasmModule: mocks.loadWasmModule }))
vi.mock('@stemproof/ui', () => ({
  StudioHeading: ({ title, actions, children }: { title: string; actions?: React.ReactNode; children?: React.ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {actions}
      {children}
    </div>
  ),
  IconArrowLeft: () => null,
  IconDownload: () => null,
  IconUpload: () => null,
}))

import Arrangement from './Arrangement'

const source = { id: 'source-0', name: 'Drums.wav', frames: 48000, pcm: new Uint8Array(8), listing: { id: 'listing-1' } }
const lane = { label: 'Drums', gain: 1, pan: 0, mute: false }
const session = {
  sources: [source],
  tracks: [lane],
  clips: [
    { source: 0, track: 0, from: 0, to: 48000, start: 0 },
    { source: 0, track: 0, from: 0, to: 48000, start: 48000 },
  ],
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:draft')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  mocks.workers.length = 0
  mocks.importRecording.mockResolvedValue({ id: 'source-new', name: 'Bass.wav', frames: 48000, pcm: new Uint8Array(4) })
  mocks.pack.mockReturnValue({ recipe: new ArrayBuffer(4), packed: new ArrayBuffer(4) })
  mocks.channel.mockReturnValue({ label: 'Lane' })
  mocks.loadWasmModule.mockResolvedValue({ module: true })
  mocks.controls = {
    picture: { url: 'blob:picture', frames: 96000, markers: [] },
    video: { current: null },
    report: vi.fn(),
    open: vi.fn(),
    message: 'Picture status',
  } as never
  mocks.market.mockReturnValue({
    share: <div>Share</div>,
    repair: vi.fn(() => <div>Repair</div>),
    actions: <div>Actions</div>,
    browse: <div>Browse</div>,
    checkout: <div>Checkout</div>,
    screen: undefined,
    dialogs: <div>Dialogs</div>,
    busy: false,
    panelOpen: false,
    offers: [],
    review: vi.fn(),
  })
  mocks.project = {
    session,
    selected: 0,
    select: vi.fn(),
    update: mocks.update,
    id: 'project-1',
    name: 'Mix',
    ready: true,
    working: false,
    open: false,
    warning: <div>Warning</div>,
    strip: <div>Strip</div>,
    controls: <div>Project controls</div>,
    newProject: vi.fn(async () => {}),
    setLicensing: vi.fn(),
  }
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const workerClass = () => mocks.workers[mocks.workers.length - 1]!

describe('Arrangement', () => {
  it('handles monitor, lane, drag/drop, rendering, player and worker callbacks', async () => {
    const onProject = vi.fn()
    const onSelection = vi.fn()
    const onBack = vi.fn()
    const { container } = render(
      <Arrangement
        active
        onProject={onProject}
        onSelection={onSelection}
        onBack={onBack}
        market={mocks.market as never}
      />,
    )
    await waitFor(() => expect(onProject).toHaveBeenCalledWith({ id: 'project-1', name: 'Mix' }))
    expect(onSelection).toHaveBeenCalledWith(['listing-1'])
    expect(screen.getByText('Picture status')).toBeTruthy()

    // Monitor update and filmstrip jump.
    fireEvent.click(screen.getByText('Update monitor'))
    expect(mocks.update).toHaveBeenCalled()
    fireEvent.click(screen.getByText('Jump filmstrip'))

    // Layout actions and callbacks passed to the market panel.
    fireEvent.click(screen.getByText('Back to recut'))
    expect(onBack).toHaveBeenCalled()
    const marketArgs = mocks.market.mock.calls[0]!
    ;(marketArgs[8] as (seconds: number) => void)(12)
    const addMarket = marketArgs[1] as (recording: unknown) => Promise<void>
    await addMarket({ id: 'market-recording', name: 'Synth.wav', frames: 48000, pcm: new Uint8Array(4) })
    await waitFor(() => expect(mocks.update).toHaveBeenCalled())

    // Lane actions.
    fireEvent.click(screen.getByText('Copy clip'))
    await waitFor(() => expect(screen.queryByText('Paste clip')).toBeTruthy())
    fireEvent.click(screen.getByText('Paste clip'))
    fireEvent.click(screen.getByText('Toggle solo'))
    fireEvent.click(screen.getByText('Repeat clip'))
    fireEvent.click(screen.getByText('Change lane'))
    fireEvent.click(screen.getByText('Remove clip'))

    // Drag over/leave and drop with files.
    const fieldset = container.querySelector('fieldset')!
    const audioFile = new File([new Uint8Array([1, 2])], 'new.wav', { type: 'audio/wav' })
    fireEvent.dragOver(fieldset, { dataTransfer: { types: ['Files'] } })
    expect(fieldset.getAttribute('data-drag')).toBe('true')
    fireEvent.dragLeave(fieldset, { relatedTarget: null })
    fireEvent.drop(fieldset, { dataTransfer: { types: ['Files'], files: [audioFile] } })
    await waitFor(() => expect(mocks.importRecording).toHaveBeenCalledWith(audioFile))

    // Render, worker error and success paths, then player actions.
    fireEvent.click(screen.getByText('Render draft'))
    await waitFor(() => expect(workerClass().postMessage).toHaveBeenCalled())
    await act(async () => workerClass().onerror?.())
    expect(screen.getByText('Could not load the local renderer.')).toBeTruthy()

    fireEvent.click(screen.getByText('Render draft'))
    await waitFor(() => expect(workerClass().onmessage).toBeTypeOf('function'))
    await act(async () => workerClass().onmessage?.({ data: { wav: new Uint8Array([1, 2]) } }))
    await waitFor(() => expect(screen.getByLabelText('Stereo draft')).toBeTruthy())
    expect(URL.revokeObjectURL).toBeDefined()

    const audio = screen.getByLabelText('Stereo draft') as HTMLAudioElement
    Object.defineProperty(audio, 'currentTime', { value: 1, configurable: true })
    fireEvent.timeUpdate(audio)
    const immediate = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void) => {
      fn()
      return 0 as never
    }) as never)
    fireEvent.click(screen.getByText('Save arrangement'))
    fireEvent.click(screen.getByText('Save original recordings · Keep private'))
    immediate.mockRestore()
    expect(HTMLAnchorElement.prototype.click).toHaveBeenCalled()
    expect(URL.revokeObjectURL).toHaveBeenCalled()
  })
})
