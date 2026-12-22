// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Listing } from '../catalog/arrangement'

const controls = vi.hoisted(() => ({
  preview: vi.fn(),
  issue: vi.fn((error: unknown) => (error instanceof Error ? error.message : 'Preview unavailable.')),
}))

vi.mock('../catalog/arrangement', () => ({ preview: controls.preview }))
vi.mock('../catalog/api', () => ({ issue: controls.issue }))

import { useAudition } from './useAudition'

const originalAudioContext = globalThis.AudioContext
const originalRaf = globalThis.requestAnimationFrame
const originalCancel = globalThis.cancelAnimationFrame

type FakeSource = {
  buffer: AudioBuffer | null
  connected: unknown
  onended: (() => void) | null
  started: Array<[number, number]>
  stopped: number
  connect(target: unknown): void
  start(start: number, offset: number): void
  stop(): void
  disconnect(): void
}

const contexts: FakeContext[] = []
class FakeContext {
  state: AudioContextState = 'suspended'
  currentTime = 0
  destination = {}
  sources: FakeSource[] = []
  resumed = 0
  closed = 0
  async resume() {
    this.resumed++
    this.state = 'running'
  }
  async close() {
    this.closed++
    this.state = 'closed'
  }
  createBuffer(channels: number, frames: number, rate: number) {
    expect(rate).toBe(48000)
    return {
      duration: frames / rate,
      numberOfChannels: channels,
      length: frames,
      getChannelData: () => new Float32Array(frames),
    } as unknown as AudioBuffer
  }
  createBufferSource() {
    const source = {
      buffer: null as AudioBuffer | null,
      connected: null as unknown,
      onended: null as (() => void) | null,
      started: [] as Array<[number, number]>,
      stopped: 0,
      connect(target: unknown) {
        source.connected = target
      },
      start(...args: [number, number]) {
        source.started.push(args)
      },
      stop() {
        source.stopped++
      },
      disconnect() {
        source.connected = null
      },
    }
    this.sources.push(source)
    return source as unknown as AudioBufferSourceNode
  }
  constructor() {
    contexts.push(this)
  }
}

let rafQueue: FrameRequestCallback[] = []
afterEach(() => {
  cleanup()
  contexts.length = 0
  rafQueue = []
  globalThis.AudioContext = originalAudioContext
  globalThis.requestAnimationFrame = originalRaf
  globalThis.cancelAnimationFrame = originalCancel
  vi.clearAllMocks()
})

const stem = { id: 'stem-1', title: 'Stem' } as Listing
const pcm = new Uint8Array(96000)
for (const [i, sample] of [0, 1000, -1000, 32767].entries()) {
  new DataView(pcm.buffer).setInt16(i * 2, sample, true)
}

function Probe({ initial }: { initial?: Listing }) {
  const audio = useAudition()
  return (
    <div>
      <span data-testid="state">
        {JSON.stringify({
          active: audio.activeId,
          loading: audio.loadingId,
          playing: audio.playing,
          time: audio.currentTime,
          duration: audio.duration,
          error: audio.error,
          peak: audio.samples ? Math.max(...audio.samples) : null,
        })}
      </span>
      <button onClick={() => audio.toggle(initial ?? stem)}>toggle</button>
      <button onClick={() => audio.seek(initial ?? stem, 0.5)}>seek</button>
      <button onClick={() => audio.seek({ ...stem, id: 'other' }, 0.5)}>seek-other</button>
      <button onClick={() => audio.seek(initial ?? stem, 99)}>end</button>
      <button onClick={audio.stop}>stop</button>
    </div>
  )
}

function state() {
  return JSON.parse(document.querySelector('[data-testid="state"]')!.textContent!)
}

test('loads, plays, ticks, seeks, pauses, ends and stops preview audio', async () => {
  globalThis.AudioContext = FakeContext as unknown as typeof AudioContext
  globalThis.requestAnimationFrame = vi.fn((callback: FrameRequestCallback) => {
    rafQueue.push(callback)
    return rafQueue.length
  }) as unknown as typeof requestAnimationFrame
  globalThis.cancelAnimationFrame = vi.fn(() => {
    rafQueue = []
  }) as unknown as typeof cancelAnimationFrame
  controls.preview.mockResolvedValue({
    id: 'stem-1',
    name: 'Stem',
    frames: 4,
    channels: 1,
    pcm,
  })
  render(<Probe />)
  fireEvent.click(document.querySelectorAll('button')[0]!)
  await vi.waitFor(() => expect(state().playing).toBe(true))
  expect(state().active).toBe('stem-1')
  expect(state().duration).toBe(1)
  expect(state().peak).toBe(32767)
  const context = contexts[0]!
  expect(context.resumed).toBe(1)
  expect(context.sources).toHaveLength(1)
  expect(context.sources[0]!.started).toEqual([[0, 0]])

  // Ticking updates time and loops with RAF.
  context.currentTime = 1 / 48000
  rafQueue.shift()!(1)
  expect(state().time).toBeCloseTo(1 / 48000)
  expect(rafQueue.length).toBe(1)

  // Pause stores the elapsed offset, then seeks while paused.
  fireEvent.click(document.querySelectorAll('button')[0]!)
  expect(state().playing).toBe(false)
  context.currentTime = 2 / 48000
  fireEvent.click(document.querySelectorAll('button')[1]!)
  expect(state().time).toBeCloseTo(0.5)

  // Seeking other stems is ignored; seeking to the end stops playback.
  fireEvent.click(document.querySelectorAll('button')[2]!)
  expect(state().time).toBeCloseTo(0.5)
  fireEvent.click(document.querySelectorAll('button')[3]!)
  expect(state().playing).toBe(false)
  expect(state().time).toBeCloseTo(1)

  // Seek while playing triggers restart at the new offset.
  fireEvent.click(document.querySelectorAll('button')[0]!)
  await vi.waitFor(() => expect(state().playing).toBe(true))
  fireEvent.click(document.querySelectorAll('button')[1]!)
  await vi.waitFor(() => expect(context.sources.length).toBeGreaterThanOrEqual(3))
  expect(state().playing).toBe(true)
  expect(context.sources.at(-1)!.started.at(-1)![1]).toBeCloseTo(0.5)

  // Natural end resets playback state.
  const last = context.sources.at(-1)!
  expect(last.onended).toBeTypeOf('function')
  act(() => last.onended!())
  expect(state().playing).toBe(false)
  expect(state().time).toBe(0)

  // Stop clears the active preview; removing the component closes the context.
  fireEvent.click(document.querySelectorAll('button')[4]!)
  expect(state().active).toBeNull()
  cleanup()
  expect(context.closed).toBe(1)
})

test('reuses cached previews, ignores stale requests and reports load errors', async () => {
  globalThis.AudioContext = FakeContext as unknown as typeof AudioContext
  globalThis.requestAnimationFrame = vi.fn(() => 1) as unknown as typeof requestAnimationFrame
  globalThis.cancelAnimationFrame = vi.fn() as unknown as typeof cancelAnimationFrame
  controls.preview.mockResolvedValue({ id: 'stem-1', name: 'Stem', frames: 48000, channels: 1, pcm })
  const { rerender } = render(<Probe />)
  fireEvent.click(document.querySelectorAll('button')[0]!)
  await vi.waitFor(() => expect(state().playing).toBe(true))
  const before = contexts[0]!.sources.length
  fireEvent.click(document.querySelectorAll('button')[0]!)
  expect(state().playing).toBe(false)
  fireEvent.click(document.querySelectorAll('button')[0]!)
  await vi.waitFor(() => expect(state().playing).toBe(true))
  expect(controls.preview).toHaveBeenCalledTimes(1)
  expect(contexts[0]!.sources.length).toBe(before + 1)

  // Error path reports the issue message for a new stem.
  const second = { ...stem, id: 'stem-2' }
  rerender(<Probe initial={second} />)
  controls.preview.mockRejectedValueOnce(Error('Preview failed'))
  fireEvent.click(document.querySelectorAll('button')[4]!)
  fireEvent.click(document.querySelectorAll('button')[0]!)
  await vi.waitFor(() => expect(state().error).toBe('Preview failed'))
  expect(state().loading).toBeNull()

  // Stopping before the preview resolves discards the stale result.
  let resolve!: (value: unknown) => void
  controls.preview.mockReturnValueOnce(new Promise((res) => { resolve = res }))
  fireEvent.click(document.querySelectorAll('button')[4]!)
  fireEvent.click(document.querySelectorAll('button')[0]!)
  fireEvent.click(document.querySelectorAll('button')[4]!)
  resolve({ id: 'stem-2', name: 'Stem', frames: 48000, channels: 1, pcm })
  await Promise.resolve()
  await Promise.resolve()
  expect(state().playing).toBe(false)
  expect(state().loading).toBeNull()
  expect(state().active).toBeNull()

  // Stopping after buffer load while resume is pending also discards stale work.
  let resume!: () => void
  const originalResume = FakeContext.prototype.resume
  FakeContext.prototype.resume = function () {
    this.resumed++
    this.state = 'running'
    return new Promise<void>((res) => { resume = res })
  }
  contexts[0]!.state = 'suspended'
  controls.preview.mockResolvedValueOnce({ id: 'stem-2', name: 'Stem', frames: 48000, channels: 1, pcm })
  fireEvent.click(document.querySelectorAll('button')[0]!)
  await vi.waitFor(() => expect(resume).toBeDefined())
  fireEvent.click(document.querySelectorAll('button')[4]!)
  resume()
  await Promise.resolve()
  expect(state().active).toBeNull()
  FakeContext.prototype.resume = originalResume
})
