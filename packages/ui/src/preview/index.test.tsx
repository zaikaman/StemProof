// @vitest-environment happy-dom
import { act, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { usePreview } from './index'

const originalFetch = globalThis.fetch
const originalAudioContext = globalThis.AudioContext

const contexts: FakeAudioContext[] = []

class FakeAudioContext {
  constructor() {
    contexts.push(this)
  }
  state: AudioContextState = 'suspended'
  currentTime = 0
  destination = {}
  onstatechange: (() => void) | null = null
  sources: Array<{ buffer: unknown; loop: boolean; loopEnd: number; stopped: boolean; startedAt: number | null; offset: number }> = []
  gains: Array<{ gain: { value: number; targets: Array<[number, number, number]> }; connected: unknown }> = []
  analyser: unknown
  closed = false

  async resume() {
    this.state = 'running'
  }

  async suspend() {
    this.state = 'suspended'
  }

  async close() {
    this.closed = true
    this.state = 'closed'
  }

  decodeAudioData(buffer: ArrayBuffer) {
    return Promise.resolve({ byteLength: buffer.byteLength } as unknown as AudioBuffer)
  }

  createAnalyser() {
    const analyser = { fftSize: 0, smoothingTimeConstant: 0, connect: vi.fn() }
    this.analyser = analyser
    return analyser as unknown as AnalyserNode
  }

  createGain() {
    const gain = {
      value: 1,
      targets: [] as Array<[number, number, number]>,
      setTargetAtTime: (value: number, start: number, constant: number) => {
        gain.targets.push([value, start, constant])
        gain.value = value
      },
    }
    const node = {
      gain,
      context: this,
      connected: null as unknown,
      connect(target: unknown) {
        node.connected = target
      },
    }
    this.gains.push(node)
    return node as unknown as GainNode
  }

  createBufferSource() {
    const source = {
      buffer: null as unknown,
      loop: false,
      loopEnd: 0,
      stopped: false,
      startedAt: null as number | null,
      offset: 0,
      connected: null as unknown,
      connect(node: unknown) {
        source.connected = node
      },
      start: (when: number, offset = 0) => {
        source.startedAt = when
        source.offset = offset
      },
      stop: (_when?: number) => {
        source.stopped = true
      },
    }
    this.sources.push(source)
    return source as unknown as AudioBufferSourceNode
  }
}

beforeEach(() => {
  globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('missing')) return new Response('no', { status: 404 })
    return new Response(new Uint8Array([1, 2, 3, 4]).buffer, { status: 200 })
  }) as unknown as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
  globalThis.AudioContext = originalAudioContext
  vi.restoreAllMocks()
})

describe('usePreview', () => {
  test('loads audio, plays, mixes, seeks, changes edition and pauses', async () => {
    contexts.length = 0
    const { result, unmount } = renderHook(() => usePreview())
    expect(result.current.playing).toBe(false)
    expect(result.current.duration).toBe(15)
    expect(result.current.solo).toBe(-1)
    expect(result.current.error).toBe(false)
    expect(result.current.position()).toBe(0)

    await act(async () => {
      await result.current.toggle(true)
    })
    await waitFor(() => expect(result.current.playing).toBe(true))
    const ctx = contexts[0]!
    expect(ctx).toBeDefined()
    const analyser = (result.current.analyser as unknown as { current: { fftSize: number; smoothingTimeConstant: number } }).current
    expect(analyser.fftSize).toBe(256)
    expect(analyser.smoothingTimeConstant).toBe(0.72)
    expect(result.current.position()).toBe(0)

    act(() => result.current.mix(1))
    expect(result.current.solo).toBe(1)
    act(() => result.current.audition(2))
    expect(result.current.solo).toBe(2)
    act(() => result.current.audition(2))
    expect(result.current.solo).toBe(-1)
    act(() => result.current.mix(-1))
    expect(result.current.solo).toBe(-1)

    act(() => result.current.seek(10))
    expect(result.current.position()).toBe(10)
    ctx.currentTime = 3.02
    expect(result.current.position()).toBe(13)
    act(() => result.current.seek(999))
    expect(result.current.position()).toBe(0)
    act(() => result.current.seek(-5))
    expect(result.current.position()).toBe(0)

    act(() => result.current.edition(6, false))
    expect(result.current.duration).toBe(6)
    act(() => result.current.edition(4))
    await waitFor(() => expect(result.current.playing).toBe(true))
    expect(result.current.duration).toBe(4)

    await act(async () => {
      await result.current.toggle(false)
    })
    expect(result.current.playing).toBe(false)

    unmount()
    expect(ctx.closed).toBe(true)
  })

  test('reports audio errors and recovers on retry', async () => {
    let failures = 1
    globalThis.fetch = vi.fn(async () => {
      if (failures-- > 0) return new Response('missing', { status: 404 })
      return new Response(new Uint8Array([1, 2, 3, 4]).buffer, { status: 200 })
    }) as unknown as typeof fetch
    const { result, unmount } = renderHook(() => usePreview())
    await act(async () => {
      await result.current.toggle(true)
    })
    expect(result.current.error).toBe(true)
    expect(result.current.playing).toBe(false)

    await act(async () => {
      await result.current.toggle(true)
    })
    expect(result.current.error).toBe(false)
    await waitFor(() => expect(result.current.playing).toBe(true))

    act(() => result.current.audition(0))
    expect(result.current.solo).toBe(0)
    unmount()
  })
})
