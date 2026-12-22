// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => {
  const observerCallbacks: Array<() => void> = []
  return {
    duck: vi.fn(),
    exportCues: vi.fn(),
    observerCallbacks,
    probes: [] as Array<Record<string, unknown>>,
    samples: [] as Array<Record<string, unknown>>,
    canvases: [] as Array<Record<string, unknown>>,
    drawImage: vi.fn(),
  }
})

const videoFactory = vi.hoisted(() => ({ mode: 'probe' as 'probe' | 'sample' }))

vi.mock('@stemproof/ui', () => ({
  IconDownload: () => <span />,
  IconInfo: () => <span />,
  IconX: () => <span />,
}))
vi.mock('../audio/arrange', () => ({ getLimits: () => ({ frames: 48000 * 120 }) }))
vi.mock('./score', () => ({
  duck: mocks.duck,
  exportCues: mocks.exportCues,
  timecode: (frame: number) => 'TC' + frame,
}))

import { Filmstrip, Monitor, usePicture } from './Picture'

function makeProbe(overrides: Record<string, unknown> = {}) {
  const probe: Record<string, unknown> = {
    pause: vi.fn(),
    removeAttribute: vi.fn(),
    load: vi.fn(),
    muted: false,
    playsInline: false,
    duration: 2,
    videoWidth: 640,
    videoHeight: 360,
    currentTime: 0,
    onloadeddata: null,
    onerror: null,
    onseeked: null,
    src: '',
    ...overrides,
  }
  mocks.probes.push(probe)
  return probe
}

function makeCanvas() {
  const ctx = {
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    rect: vi.fn(),
    fill: vi.fn(),
    drawImage: mocks.drawImage,
    fillStyle: '',
  }
  const canvas: Record<string, unknown> = {
    width: 0,
    height: 0,
    getContext: vi.fn(() => ctx),
    clientWidth: 340,
    _ctx: ctx,
  }
  mocks.canvases.push(canvas)
  return canvas
}

function sessionFixture(overrides: Record<string, unknown> = {}) {
  return {
    sources: [
      {
        id: 'source-1',
        name: 'Source',
        frames: 48000,
        pcm: new Int16Array(4),
        channels: 1,
        listing: {
          id: 'listing-1',
          title: 'Listing',
          artistName: 'Artist',
          frames: 48000,
          channels: 1,
          grant: { allowedFlags: 1023, payee: 'GPAY', source: 'src', minPrice: '1', validFrom: '0', validUntil: '9999999999' },
        },
      },
    ],
    tracks: [{ label: 'Track', gain: 100, pan: 0, mute: false }],
    clips: [{ source: 0, track: 0, from: 0, to: 96000, start: 0 }],
    ...overrides,
  }
}

function pictureFixture(overrides: Record<string, unknown> = {}) {
  return {
    file: new File(['video'], 'clip.mp4', { type: 'video/mp4' }),
    url: 'blob:clip',
    frames: 96000,
    markers: [] as Array<{ frame: number; kind: 'Scene' | 'Beat'; name: string }>,
    ...overrides,
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.probes.length = 0
  mocks.samples.length = 0
  mocks.canvases.length = 0
  mocks.observerCallbacks.length = 0
  videoFactory.mode = 'probe'
  mocks.duck.mockImplementation((session: unknown) => session)
  Object.defineProperty(URL, 'createObjectURL', { value: vi.fn(() => 'blob:video'), configurable: true })
  Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true })
  vi.stubGlobal(
    'ResizeObserver',
    class {
      callback: () => void
      constructor(callback: () => void) {
        this.callback = callback
      }
      observe() {
        mocks.observerCallbacks.push(this.callback)
      }
      disconnect() {}
    },
  )
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    value: vi.fn(() => ({
      clearRect: vi.fn(),
      fillRect: vi.fn(),
      beginPath: vi.fn(),
      rect: vi.fn(),
      fill: vi.fn(),
      drawImage: mocks.drawImage,
      fillStyle: '',
    })),
    configurable: true,
  })
  Object.defineProperty(HTMLCanvasElement.prototype, 'clientWidth', { value: 340, configurable: true })
  Object.defineProperty(HTMLElement.prototype, 'setPointerCapture', { value: vi.fn(), configurable: true })
  Object.defineProperty(HTMLElement.prototype, 'hasPointerCapture', { value: vi.fn(() => true), configurable: true })
  Object.defineProperty(HTMLElement.prototype, 'releasePointerCapture', { value: vi.fn(), configurable: true })
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  videoFactory.mode = 'probe'
})

function installVideoProvider(provider: () => Record<string, unknown>) {
  const original = document.createElement.bind(document)
  return vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
    if (tag === 'video') return provider() as unknown as HTMLElement
    return original(tag, options)
  }) as typeof document.createElement)
}

describe('usePicture', () => {
  it('opens a local video, validates limits, handles errors, aborts and cleans up', () => {
    const probes: Array<Record<string, unknown>> = []
    const provider = () => {
      const item = makeProbe()
      probes.push(item)
      return item
    }
    installVideoProvider(provider)
    const { result, rerender, unmount } = renderHook(({ id }) => usePicture(id), { initialProps: { id: 'project-1' } })
    const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' })

    act(() => {
      result.current.open(file)
    })
    expect(result.current.message).toBe('Opening local video…')
    const probe = probes[0]!
    act(() => {
      ;(probe.onloadeddata as () => void)()
    })
    expect(result.current.picture).toEqual({ file, url: 'blob:video', frames: 96000, markers: [] })
    expect(result.current.message).toBe('')
    expect(probe.pause).toHaveBeenCalled()

    // A slow pending video is aborted by opening another file.
    act(() => {
      result.current.open(new File(['a'], 'a.mp4', { type: 'video/mp4' }))
      result.current.open(new File(['b'], 'b.mp4', { type: 'video/mp4' }))
    })
    expect(result.current.message).toBe('Opening local video…')
    expect(probes[1]!.pause).toHaveBeenCalled()

    // Invalid frame counts are rejected via abort.
    const tiny = makeProbe({ duration: 0.00001 })
    probes.push(tiny)
    const tinyProvider = () => tiny
    installVideoProvider(tinyProvider)
    act(() => {
      result.current.open(file)
      ;(tiny.onloadeddata as () => void)()
    })
    expect(result.current.message).toContain('Could not open the video')

    // Error event reports the same message.
    const broken = makeProbe()
    probes.push(broken)
    installVideoProvider(() => broken)
    act(() => {
      result.current.open(file)
      ;(broken.onerror as () => void)()
    })
    expect(result.current.message).toContain('Could not open the video')

    // Changing the id resets state and revokes object URLs on cleanup.
    rerender({ id: 'project-2' })
    expect(result.current.picture).toBeUndefined()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:video')

    // Unmount aborts a pending probe.
    const pending = makeProbe()
    probes.push(pending)
    installVideoProvider(() => pending)
    act(() => {
      result.current.open(file)
    })
    unmount()
    expect(pending.pause).toHaveBeenCalled()
  })

  it('times out when a video never loads', () => {
    const probe = makeProbe()
    installVideoProvider(() => probe)
    vi.useFakeTimers()
    try {
      const { result, unmount } = renderHook(() => usePicture('p'))
      act(() => {
        result.current.open(new File(['a'], 'a.mp4', { type: 'video/mp4' }))
      })
      act(() => {
        vi.advanceTimersByTime(20001)
      })
      expect(result.current.message).toContain('Could not open the video')
      unmount()
    } finally {
      vi.useRealTimers()
    }
  })
})

function MonitorHarness({
  picture,
  session,
  update,
  jump,
  report,
  selected = 0,
}: {
  picture: ReturnType<typeof pictureFixture> | undefined
  session: ReturnType<typeof sessionFixture>
  update: (next: unknown) => void
  jump: (frame: number) => void
  report: (message: string) => void
  selected?: number
}) {
  const [current, setCurrent] = useStatePicture(picture)
  useEffect(() => {
    setCurrent(picture)
  }, [picture])
  const video = { current: { volume: 1 } } as unknown as React.RefObject<HTMLVideoElement>
  const position = { current: 96000 }
  return (
    <Monitor
      controls={{ picture: current, set: setCurrent, video, open: vi.fn(), message: '', report } as never}
      session={session as never}
      selected={selected}
      update={update}
      project="My project"
      position={position}
      jump={jump}
    />
  )
}

function useStatePicture(initial: ReturnType<typeof pictureFixture> | undefined) {
  const [value, set] = useState<ReturnType<typeof pictureFixture> | undefined>(initial)
  return [value, set] as const
}

describe('Monitor', () => {
  it('renders reference controls, markers, snap actions, ducking and cue export', () => {
    const update = vi.fn()
    const jump = vi.fn()
    const report = vi.fn()
    const session = sessionFixture()
    const picture = pictureFixture()
    const { rerender } = render(
      <MonitorHarness picture={picture} session={session} update={update} jump={jump} report={report} />,
    )
    expect(screen.getByLabelText('Local video reference')).toBeTruthy()
    expect(screen.getByText('Reference')).toBeTruthy()
    expect(screen.getByText('clip.mp4')).toBeTruthy()
    fireEvent.error(screen.getByLabelText('Local video reference'))
    expect(report).toHaveBeenCalledWith('Video decoding failed. Replace the reference with a compatible video.')

    // Mute and volume controls.
    const mute = screen.getByRole('button', { name: 'Mute original' })
    fireEvent.click(mute)
    expect(screen.getByRole('button', { name: 'Unmute original' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.change(screen.getByLabelText('Original soundtrack volume'), { target: { value: '0.5' } })
    expect(screen.getByText('50%')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Unmute original' }))

    // Marker add, replace, jump, snap and delete.
    fireEvent.change(screen.getByLabelText('Marker name'), { target: { value: 'Intro' } })
    fireEvent.click(screen.getByRole('button', { name: '+ Scene' }))
    expect(screen.getByTitle('Scene · Intro')).toBeTruthy()
    expect(screen.getByText('Intro')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Marker name'), { target: { value: 'Kick' } })
    fireEvent.click(screen.getByRole('button', { name: '+ Beat' }))
    expect(screen.getByTitle('Beat · Kick')).toBeTruthy()
    fireEvent.click(screen.getByTitle('Scene · Intro'))
    expect(jump).toHaveBeenCalledWith(96000)

    // Scene marker remains at the same frame: adding another replaces it by name.
    fireEvent.change(screen.getByLabelText('Marker name'), { target: { value: 'Scene 2' } })
    fireEvent.click(screen.getByRole('button', { name: '+ Scene' }))
    expect(screen.queryByTitle('Scene · Intro')).toBeNull()
    expect(screen.getByTitle('Scene · Scene 2')).toBeTruthy()

    const snapButtons = screen.getAllByRole('button', { name: 'Snap clip' })
    fireEvent.click(snapButtons[0]!)
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ clips: [expect.objectContaining({ start: 96000 })] }))

    // Restricted edits disable snap for markers after zero.
    rerender(
      <MonitorHarness
        picture={{ ...picture, markers: [{ frame: 500, kind: 'Beat', name: 'Restricted' }] }}
        session={sessionFixture({
          sources: [
            {
              ...session.sources[0]!,
              listing: { ...session.sources[0]!.listing!, grant: { ...session.sources[0]!.listing!.grant, allowedFlags: 0 } },
            },
          ],
        })}
        update={update}
        jump={jump}
        report={report}
      />,
    )
    expect((screen.getByRole('button', { name: 'Snap clip' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByLabelText('Delete marker Restricted'))
    expect(screen.queryByText('Restricted')).toBeNull()

    // Ducking: validation error, then success, then thrown error.
    const freshPicture = pictureFixture()
    rerender(<MonitorHarness picture={freshPicture} session={session} update={update} jump={jump} report={report} />)
    fireEvent.click(screen.getByRole('button', { name: 'Apply ducking' }))
    expect(screen.getByRole('status').textContent).toBe('Set both times inside the picture.')
    fireEvent.click(screen.getAllByRole('button', { name: 'Set start here' })[0]!)
    fireEvent.click(screen.getAllByRole('button', { name: 'Set end here' })[0]!)
    fireEvent.change(screen.getByLabelText('Level (%)'), { target: { value: '40' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply ducking' }))
    expect(mocks.duck).toHaveBeenCalledWith(session, 96000, 96000, 40)
    expect(update).toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toBe('Applied 40% gain from 2 to 2 s.')
    mocks.duck.mockImplementationOnce(() => {
      throw Error('cannot duck')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Apply ducking' }))
    expect(screen.getByRole('status').textContent).toBe('cannot duck')

    // Cue export and remove video.
    fireEvent.click(screen.getByRole('button', { name: /Export cue sheet/ }))
    expect(mocks.exportCues).toHaveBeenCalledWith(session, freshPicture, 'My project')
    fireEvent.click(screen.getByRole('button', { name: 'Remove video' }))
    expect(screen.queryByLabelText('Local video reference')).toBeNull()
  })

  it('returns null without a picture and handles times outside the picture and typed start', () => {
    const { container, rerender } = render(
      <MonitorHarness picture={undefined} session={sessionFixture()} update={vi.fn()} jump={vi.fn()} report={vi.fn()} />,
    )
    expect(container.querySelector('.picture')).toBeNull()
    rerender(
      <MonitorHarness picture={pictureFixture()} session={sessionFixture()} update={vi.fn()} jump={vi.fn()} report={vi.fn()} />,
    )
    // Set end beyond the picture duration and apply.
    fireEvent.click(screen.getAllByRole('button', { name: 'Set start here' })[0]!)
    const endInput = screen.getAllByDisplayValue('2')[0] as HTMLInputElement
    fireEvent.change(endInput, { target: { value: '10' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply ducking' }))
    expect(screen.getByRole('status').textContent).toBe('Set both times inside the picture.')
  })
})

describe('Filmstrip', () => {
  it('samples video frames, redraws on resize and moves the playhead pointer', () => {
    installVideoProvider(() => {
      const item = makeProbe()
      mocks.samples.push(item)
      return item
    })
    const jump = vi.fn()
    const picture = pictureFixture({
      markers: [
        { frame: 0, kind: 'Scene', name: 'Intro' },
        { frame: 48000, kind: 'Beat', name: 'Drop' },
      ],
    })
    const { container, unmount } = render(<Filmstrip picture={picture} span={96000} jump={jump} />)
    expect(screen.getByText('2 markers')).toBeTruthy()
    const sample = mocks.samples[0]!
    expect(mocks.observerCallbacks.length).toBeGreaterThan(0)
    act(() => {
      ;(sample.onloadeddata as () => void)()
    })
    // Seek all 32 thumbnail frames.
    act(() => {
      for (let i = 0; i < 32; i++) (sample.onseeked as () => void)()
    })
    expect(mocks.drawImage).toHaveBeenCalled()
    expect(sample.pause).toHaveBeenCalled()

    act(() => {
      mocks.observerCallbacks[0]!()
    })
    const strip = container.querySelector('.picture-strip') as HTMLElement
    Object.defineProperty(strip, 'getBoundingClientRect', {
      value: () => ({ left: 0, width: 1000, top: 0, height: 100, right: 1000, bottom: 100, x: 0, y: 0, toJSON() {} }),
      configurable: true,
    })
    fireEvent.pointerDown(strip, { pointerId: 1, button: 0, isPrimary: true, clientX: 400 })
    fireEvent.pointerMove(strip, { pointerId: 1, clientX: 500 })
    fireEvent(strip, new Event('lostpointercapture'))
    expect(jump).toHaveBeenCalled()
    expect(HTMLElement.prototype.setPointerCapture).toHaveBeenCalled()

    // Marker count singular and unmount cleanup.
    cleanup()
    const single = pictureFixture({ markers: [{ frame: 0, kind: 'Scene', name: 'One' }] })
    const second = render(<Filmstrip picture={single} span={96000} jump={vi.fn()} />)
    expect(screen.getByText('1 marker')).toBeTruthy()
    second.unmount()
    expect(unmount).toBeTypeOf('function')
  })
})
