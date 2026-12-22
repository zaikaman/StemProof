// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@stemproof/ui', () => ({
  IconPause: () => null,
  IconPlay: () => null,
  Overview: () => null,
  mixerKey: () => null,
  timecode: (frames: number) => String(frames),
}))

vi.mock('../audio/arrange', () => ({
  getLimits: () => ({ frames: 5_760_000, bytes: 134_217_728, sources: 16, tracks: 16, clips: 32, unity: 1, pan: 500 }),
}))

import { Transport } from './MixTransport'

const session = {
  sources: [
    {
      id: 'source-0',
      name: 'Drums.wav',
      frames: 1000,
      channels: 1,
      pcm: new Int16Array(2000),
    },
  ],
  tracks: [{ label: 'Drums', gain: 1, pan: 0, mute: false }],
  clips: [{ source: 0, track: 0, from: 0, to: 1000, start: 0 }],
}

const audioContexts: Array<{ resume: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> }> = []

function setupAudioContext(resume: () => Promise<void>) {
  class FakeAudioContext {
    currentTime = 0
    destination = { name: 'destination' }
    resume = vi.fn(resume)
    close = vi.fn(async () => {})
    createBuffer = vi.fn((channels: number, frames: number) => ({
      numberOfChannels: channels,
      length: frames,
      getChannelData: () => new Float32Array(frames),
    }))
    createGain = vi.fn(() => ({
      gain: { value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() },
      context: { currentTime: 0 },
      connect: vi.fn(),
      disconnect: vi.fn(),
    }))
    createChannelSplitter = vi.fn(() => ({ connect: vi.fn() }))
    createChannelMerger = vi.fn(() => ({ connect: vi.fn() }))
    createAnalyser = vi.fn(() => ({
      fftSize: 32,
      connect: vi.fn(),
      getFloatTimeDomainData: vi.fn((data: Float32Array) => data.fill(2)),
    }))
    createBufferSource = vi.fn(() => ({
      buffer: null as unknown,
      connect: vi.fn((node: unknown) => node),
      start: vi.fn(),
      stop: vi.fn(),
      disconnect: vi.fn(),
    }))
    constructor() {
      audioContexts.push(this)
    }
  }
  vi.stubGlobal('AudioContext', FakeAudioContext)
}

beforeEach(() => {
  audioContexts.length = 0
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
  vi.spyOn(HTMLElement.prototype, 'focus').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function view(overrides: Record<string, unknown> = {}) {
  const boardRef = { current: null as HTMLDivElement | null }
  const video = { current: null as HTMLVideoElement | null }
  const clock = { current: 0 }
  const setZoom = vi.fn()
  const setSnap = vi.fn()
  const result = render(
    <main>
      <audio data-testid="player" />
      <div
        ref={(el) => {
          boardRef.current = el
          if (el && !el.querySelector('.ar-clip')) {
            const clip = document.createElement('button')
            clip.className = 'ar-clip'
            clip.setAttribute('aria-pressed', 'true')
            el.appendChild(clip)
            const display = document.createElement('span')
            display.className = 'picture-clock'
            el.appendChild(display)
            const meter = document.createElement('meter')
            meter.className = 'meter'
            el.appendChild(meter)
          }
        }}
      />
      <Transport
        video={video}
        picture={{ url: 'blob:picture', frames: 96000, markers: [] } as never}
        clock={clock}
        span={48000}
        cue={undefined}
        session={session as never}
        active
        board={boardRef as never}
        solo={-1}
        selected={0}
        zoom={1}
        setZoom={setZoom}
        snap={480}
        setSnap={setSnap}
        {...overrides}
      />
    </main>,
  )
  return { ...result, boardRef, video, clock, setZoom, setSnap }
}

describe('MixTransport', () => {
  it('handles play failure, seek, loop, zoom, snap and locate controls', async () => {
    setupAudioContext(async () => {
      throw Error('denied')
    })
    const { container, rerender, boardRef, video, clock, setZoom, setSnap } = view()
    const play = screen.getByLabelText('Play mix')
    fireEvent.click(play)
    await act(async () => {
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toBe('Preview unavailable. Render a draft to listen.')
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText('Playhead'), { target: { value: '0.5' } })
    expect(clock.current).toBe(0.5)
    fireEvent.click(screen.getByText('Loop clip'))
    expect(screen.getByText('Loop clip').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByLabelText('Timeline zoom'))
    expect(setZoom).toHaveBeenCalledWith(2)
    fireEvent.click(screen.getByText('Snap 0.01s'))
    expect(setSnap).toHaveBeenCalledWith(4800)
    fireEvent.click(screen.getByText(/Show clip/))
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()

    // Zoom and snap cycles through their other values.
    rerender(
      <Transport
        video={video}
        picture={{ url: 'blob:picture', frames: 96000, markers: [] } as never}
        clock={clock}
        span={48000}
        cue={undefined}
        session={session as never}
        active
        board={boardRef as never}
        solo={-1}
        selected={0}
        zoom={4}
        setZoom={setZoom}
        snap={4800}
        setSnap={setSnap}
      />,
    )
    fireEvent.click(screen.getAllByLabelText('Timeline zoom').at(-1)!)
    expect(setZoom).toHaveBeenLastCalledWith(1)
    fireEvent.click(screen.getAllByText('Snap 0.1s').at(-1)!)
    expect(setSnap).toHaveBeenLastCalledWith(24000)
  })

  it('starts playback, renders live meters and falls back when video playback fails', async () => {
    setupAudioContext(async () => {})
    const { container, video } = view({ active: false })
    video.current = {
      currentTime: 0,
      seeking: false,
      paused: false,
      play: vi.fn(async () => {
        throw Error('video denied')
      }),
      pause: vi.fn(),
    } as never
    // Re-render active with the video attached.
    const { rerender } = { rerender: () => {} }
    void rerender
    cleanup()
    setupAudioContext(async () => {})
    const second = view({ active: true })
    second.video.current = {
      currentTime: 0,
      seeking: false,
      paused: false,
      play: vi.fn(async () => {
        throw Error('video denied')
      }),
      pause: vi.fn(),
    } as never
    // Transport reads video prop object; update before render through a fresh view.
    cleanup()
    const videoRef = { current: null as HTMLVideoElement | null }
    videoRef.current = {
      currentTime: 0,
      seeking: false,
      paused: false,
      play: vi.fn(async () => {
        throw Error('video denied')
      }),
      pause: vi.fn(),
    } as never
    const boardRef = { current: null as HTMLDivElement | null }
    const clock = { current: 0 }
    render(
      <main>
        <div
          ref={(el) => {
            boardRef.current = el
            if (el && !el.querySelector('.meter')) {
              const meter = document.createElement('meter')
              meter.className = 'meter'
              el.appendChild(meter)
            }
          }}
        />
        <Transport
          video={videoRef as never}
          picture={{ url: 'blob:picture', frames: 96000, markers: [] } as never}
          clock={clock as never}
          span={48000}
          cue={undefined}
          session={session as never}
          active
          board={boardRef as never}
          solo={-1}
          selected={0}
          zoom={1}
          setZoom={vi.fn()}
          snap={480}
          setSnap={vi.fn()}
        />
      </main>,
    )
    fireEvent.click(screen.getByLabelText('Play mix'))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 60))
    })
    expect(screen.getByText('Clipping detected. Lower channel gains.')).toBeTruthy()
    // Cleanup exercises context close and interval teardown.
    cleanup()
    expect(audioContexts.at(-1)!.close).toHaveBeenCalled()
  })
})
