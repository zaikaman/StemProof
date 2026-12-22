// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { transport } from './transport'

const originalAudioContext = globalThis.AudioContext
const originalRaf = globalThis.requestAnimationFrame
const originalCancel = globalThis.cancelAnimationFrame

const contexts: FakeAudioContext[] = []

class FakeAudioContext {
  state: AudioContextState = 'suspended'
  currentTime = 0
  destination = {}
  onstatechange: (() => void) | null = null
  sources: Array<{
    buffer: unknown
    loop: boolean
    onended: (() => void) | null
    started: Array<[number, number]>
    stopped: boolean
    connected: unknown
    disconnected: boolean
    connect(node: unknown): void
    start(when: number, offset: number): void
    stop(): void
    disconnect(): void
  }> = []
  gains: Array<{ gain: { value: number; targets: Array<[number, number, number]> }; connected: unknown; disconnected: boolean }> = []
  closed = false
  resumeResult: Promise<void> | null = null

  constructor() {
    contexts.push(this)
  }

  resume() {
    if (this.resumeResult) return this.resumeResult
    this.state = 'running'
    return Promise.resolve()
  }

  close() {
    this.closed = true
    this.state = 'closed'
    return Promise.resolve()
  }

  createBuffer(channels: number, frames: number, rate: number) {
    expect(channels).toBe(2)
    expect(rate).toBe(48000)
    return {
      length: frames,
      numberOfChannels: channels,
      sampleRate: rate,
      getChannelData: (channel: number) => new Float32Array(frames + channel * 0),
    } as unknown as AudioBuffer
  }

  createGain() {
    const gain = {
      value: 1,
      targets: [] as Array<[number, number, number]>,
      setTargetAtTime(value: number, time: number, constant: number) {
        gain.targets.push([value, time, constant])
        gain.value = value
      },
    }
    const node = {
      gain,
      connected: null as unknown,
      disconnected: false,
      connect(target: unknown) {
        node.connected = target
      },
      disconnect() {
        node.disconnected = true
      },
    }
    this.gains.push(node)
    return node as unknown as GainNode
  }

  createBufferSource() {
    const context = this
    const source = {
      buffer: null as unknown,
      loop: false,
      onended: null as (() => void) | null,
      started: [] as Array<[number, number]>,
      stopped: false,
      connected: null as unknown,
      disconnected: false,
      connect(target: unknown) {
        source.connected = target
      },
      start(when: number, offset: number) {
        source.started.push([when, offset])
      },
      stop() {
        source.stopped = true
      },
      disconnect() {
        source.disconnected = true
      },
    }
    expect(context).toBeDefined()
    this.sources.push(source)
    return source as unknown as AudioBufferSourceNode
  }
}

let rafQueue: Array<FrameRequestCallback> = []
let nextRaf = 1

function runTick() {
  const callback = rafQueue.shift()
  callback?.(1)
}

beforeEach(() => {
  contexts.length = 0
  rafQueue = []
  nextRaf = 1
  globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext
  globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
    rafQueue.push(cb)
    return nextRaf++
  })
  globalThis.cancelAnimationFrame = vi.fn((id: number) => {
    void id
    rafQueue = []
  })
})

afterEach(() => {
  globalThis.AudioContext = originalAudioContext
  globalThis.requestAnimationFrame = originalRaf
  globalThis.cancelAnimationFrame = originalCancel
  vi.restoreAllMocks()
})

const pcm = new Uint8Array(400)

describe('audio transport', () => {
  test('plays, ticks, loops, seeks, changes volume and pauses', async () => {
    const updates: Array<[number, boolean]> = []
    const errors: number[] = []
    const player = transport((frame, playing) => updates.push([frame, playing]), () => errors.push(1))
    player.play()
    expect(contexts).toHaveLength(0)

    player.replace(pcm)
    expect(updates.at(-1)).toEqual([0, false])
    player.volume(2)
    player.volume(-1)
    expect(errors).toHaveLength(0)

    await player.play()
    const context = contexts[0]!
    expect(context.state).toBe('running')
    expect(context.sources).toHaveLength(1)
    expect(context.sources[0]!.started).toEqual([[0, 0]])
    expect(context.gains[0]!.gain.value).toBe(0)
    expect(context.gains[0]!.connected).toBe(context.destination)
    expect(context.sources[0]!.connected).toBe(context.gains[0])

    runTick()
    expect(updates.at(-1)).toEqual([0, true])

    context.currentTime = 0.5
    player.loop(true)
    expect(context.sources[0]!.loop).toBe(true)
    runTick()
    expect(updates.at(-1)).toEqual([0, true])

    player.volume(0.5)
    expect(context.gains[0]!.gain.targets.at(-1)).toEqual([0.5, 0.5, 0.01])

    player.seek(8)
    expect(context.sources[0]!.stopped).toBe(true)
    expect(context.sources).toHaveLength(2)
    expect(context.sources[1]!.started[0]![1]).toBeCloseTo(8 / 48000)
    player.seek(999)
    expect(updates.at(-1)).toEqual([100, false])
    player.seek(-5)
    expect(updates.at(-1)).toEqual([0, false])

    await player.play()
    expect(context.sources).toHaveLength(3)
    const active = context.sources[2]!
    active.onended?.()
    expect(updates.at(-1)).toEqual([100, false])

    player.pause()
    expect(updates.at(-1)).toEqual([100, false])
    player.close()
    expect(context.closed).toBe(true)
  })

  test('handles device changes, page hide, state changes, errors and resumes', async () => {
    const updates: Array<[number, boolean]> = []
    const errors: number[] = []
    const listeners: Record<string, Set<EventListener>> = {}
    const mediaDevices = {
      addEventListener: vi.fn((name: string, fn: EventListener) => {
        (listeners[name] ??= new Set()).add(fn)
      }),
      removeEventListener: vi.fn((name: string, fn: EventListener) => {
        listeners[name]?.delete(fn)
      }),
    }
    const descriptor = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
    Object.defineProperty(navigator, 'mediaDevices', { value: mediaDevices, configurable: true })
    const player = transport((frame, playing) => updates.push([frame, playing]), () => errors.push(1))
    player.replace(pcm)
    await player.play()
    const context = contexts[0]!
    for (const fn of listeners.devicechange ?? []) fn(new Event('devicechange'))
    expect(errors).toHaveLength(1)
    expect(updates.at(-1)?.[1]).toBe(false)

    await player.play()
    window.dispatchEvent(new Event('pagehide'))
    expect(updates.at(-1)?.[1]).toBe(false)

    await player.play()
    context.state = 'suspended'
    context.onstatechange?.()
    expect(updates.at(-1)?.[1]).toBe(false)

    context.resumeResult = Promise.reject(new Error('blocked'))
    await player.play()
    expect(errors).toHaveLength(2)

    player.replace(new Uint8Array(3))
    const before = contexts.length
    await player.play()
    expect(contexts.length).toBe(before)

    player.close()
    expect(mediaDevices.removeEventListener).toHaveBeenCalledWith('devicechange', expect.any(Function))
    if (descriptor) Object.defineProperty(navigator, 'mediaDevices', descriptor)
    else delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices
  })

  test('reports invalid PCM buffers through the failure callback', async () => {
    const errors: number[] = []
    const updates: Array<[number, boolean]> = []
    const player = transport((frame, playing) => updates.push([frame, playing]), () => errors.push(1))
    player.replace(new Uint8Array(5))
    await player.play()
    expect(errors).toHaveLength(1)
    expect(updates.at(-1)?.[1]).toBe(false)
    player.close()
  })
})
