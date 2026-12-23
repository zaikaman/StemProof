// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE } from '../timeline/units'
import type { Picture } from '../timeline/score'

import { Media } from './Media'

const originalCreate = document.createElement.bind(document)
const originalGetContext = HTMLCanvasElement.prototype.getContext
const originalToDataURL = HTMLCanvasElement.prototype.toDataURL
const originalImageBitmap = globalThis.createImageBitmap
let pixelClock = 0

function fakeVideo() {
  let currentTime = 0
  const listeners = new Map<string, Set<() => void>>()
  function on(event: string, fn: () => void, options?: { once?: boolean }) {
    const set = listeners.get(event) ?? new Set()
    const wrapper = () => {
      if (options?.once) set.delete(wrapper)
      fn()
    }
    set.add(wrapper)
    listeners.set(event, set)
  }
  function off(event: string, fn: () => void) {
    listeners.get(event)?.delete(fn)
  }
  function emit(event: string) {
    for (const fn of Array.from(listeners.get(event) ?? [])) fn()
  }
  const video = {
    muted: true,
    preload: 'auto',
    videoWidth: 640,
    videoHeight: 360,
    get currentTime() {
      return currentTime
    },
    set currentTime(value: number) {
      if (value === currentTime) return
      currentTime = value
      queueMicrotask(() => emit('seeked'))
    },
    set src(value: string) {
      if (value) queueMicrotask(() => emit('loadeddata'))
    },
    addEventListener: on,
    removeEventListener: off,
    removeAttribute: () => {},
    load: () => {},
  }
  return video
}

beforeEach(() => {
  pixelClock = 0
  vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
    if (tag.toLowerCase() === 'video') return fakeVideo() as never
    return originalCreate(tag, options)
  }) as typeof document.createElement)
  HTMLCanvasElement.prototype.getContext = vi.fn((kind: string) => {
    if (kind !== '2d') return null
    let source: { currentTime?: number } | undefined
    return {
      drawImage: (image: { currentTime?: number }) => {
        source = image
        pixelClock++
      },
      getImageData: () => {
        const time = Math.floor((source?.currentTime ?? 0) * RATE)
        const data = new Uint8ClampedArray(32 * 18 * 4)
        for (let i = 0; i < data.length; i++) data[i] = (time + i + pixelClock) % 255
        return { data }
      },
    } as never
  }) as never
  HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/jpeg;base64,AAAA')
  vi.stubGlobal('createImageBitmap', vi.fn(async () => ({ width: 400, height: 200, close: vi.fn() })))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  HTMLCanvasElement.prototype.getContext = originalGetContext
  HTMLCanvasElement.prototype.toDataURL = originalToDataURL
  vi.unstubAllGlobals()
  if (originalImageBitmap) globalThis.createImageBitmap = originalImageBitmap
})

function makePicture(overrides: Partial<Picture> = {}): Picture {
  return {
    file: new File([new Uint8Array(16)], 'film.mp4', { type: 'video/mp4' }),
    url: 'blob:film',
    frames: 2 * RATE,
    markers: [{ frame: 48, kind: 'Beat', name: 'Kick' }],
    ...overrides,
  }
}

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function bodyOf(call: unknown) {
  const text = call as string
  return JSON.parse(text) as { id: string; kind?: string; data?: string; frames?: number; images?: unknown[] }
}

describe('Media', () => {
  it('shares artwork, inserts visual suggestions and removes artwork', async () => {
    const send = vi.fn(async (body: string) => {
      const payload = JSON.parse(body) as { id: string }
      return response({ id: payload.id, proposal: ['warm', 'bright'] })
    })
    const suggest = vi.fn()
    const controls = { picture: undefined, set: vi.fn() } as never
    render(<Media controls={controls} send={send} suggest={suggest} />)
    expect(screen.queryByText(/Keep manual markers/)).toBeNull()

    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    const art = new File([new Uint8Array(8)], 'logo.png', { type: 'image/png' })
    fireEvent.change(input, { target: { files: [art] } })
    expect(screen.getByText('logo.png')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Send resized artwork to Luna' }))
    await screen.findByText('Visual suggestions · warm, bright')
    expect(send).toHaveBeenCalledWith(expect.any(String), expect.any(AbortSignal), 'media')
    const payload = bodyOf(send.mock.calls[0]![0])
    expect(payload.kind).toBe('artwork')
    expect(payload.data).toBe('AAAA')
    fireEvent.click(screen.getByRole('button', { name: 'Insert preferences into request' }))
    expect(suggest).toHaveBeenCalledWith('warm, bright')
    fireEvent.click(screen.getByRole('button', { name: 'Remove artwork' }))
    expect(screen.queryByText('logo.png')).toBeNull()

    const wrong = new File(['text'], 'note.txt', { type: 'text/plain' })
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type="file"]')!, { target: { files: [wrong] } })
    fireEvent.click(screen.getByRole('button', { name: 'Send resized artwork to Luna' }))
    await screen.findByText('Choose a JPEG or PNG under 4 MB.')
  })

  it('reports every media provider error and unexpected replies', async () => {
    const cases: Array<[unknown, number, string]> = [
      [{ error: 'quota' }, 429, 'Daily limit reached. Keep manual markers or retry tomorrow UTC.'],
      [{ error: 'session' }, 401, 'Reconnect your wallet.'],
      [{ error: 'refused' }, 403, 'Provider declined this request. No fallback sent.'],
      [{ error: 'media' }, 422, 'Could not decode this file on the server. Check FFmpeg and the file format.'],
      [{ error: 'other' }, 500, 'Media request unavailable. Try again later.'],
    ]
    let next: (body: string) => Response = () => response({ error: 'other' }, 500)
    const send = vi.fn(async (body: string) => next(body))
    const controls = { picture: makePicture(), set: vi.fn() } as never
    render(<Media controls={controls} send={send} suggest={() => {}} />)
    for (const [body, status, expected] of cases) {
      next = (raw) => response({ ...(body as object), id: JSON.parse(raw).id }, status)
      fireEvent.click(screen.getByRole('button', { name: 'Send MP4 including soundtrack to Gemini' }))
      await screen.findByText(expected)
    }
    next = () => response({ id: 'other', proposal: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Send MP4 including soundtrack to Gemini' }))
    await screen.findByText('Unexpected reply.')
    next = () => response({ id: JSON.parse('{}').id })
    const pending = vi.fn(async (raw: string) => {
      const parsed = JSON.parse(raw)
      return response({ id: parsed.id, proposal: [] })
    })
    send.mockImplementationOnce(pending)
    fireEvent.click(screen.getByRole('button', { name: 'Send MP4 including soundtrack to Gemini' }))
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull())
  })

  it('previews scene cues, validates markers, edits cues and adds reviewed markers', async () => {
    const send = vi.fn(async (body: string) => {
      const payload = JSON.parse(body) as { id: string }
      return response({
        id: payload.id,
        proposal: [
          { frame: 0, name: 'Opening' },
          { frame: RATE, name: 'Reveal' },
        ],
      })
    })
    const suggest = vi.fn()
    const set = vi.fn()
    const picture = makePicture()
    render(<Media controls={{ picture, set } as never} send={send} suggest={suggest} />)
    fireEvent.click(screen.getByRole('button', { name: 'Send MP4 including soundtrack to Gemini' }))
    await screen.findByText('Gemini scene estimates · review against picture')
    expect(screen.queryByRole('status')).toBeNull()
    const inputs = [...document.querySelectorAll<HTMLInputElement>('.sv-media input[type="number"]')]
    expect(inputs).toHaveLength(2)
    expect(inputs[0]!.value).toBe('0')
    expect(screen.getByText('Opening (s)')).toBeTruthy()
    fireEvent.change(inputs[0]!, { target: { value: '1' } })
    expect(screen.getByText('Reveal (s)')).toBeTruthy()

    // Make cues overlap to trigger validation.
    const updated = [...document.querySelectorAll<HTMLInputElement>('.sv-media input[type="number"]')]
    fireEvent.change(updated[1]!, { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add reviewed markers' }))
    await screen.findByText('Choose increasing cues inside the picture.')

    fireEvent.change(updated[0]!, { target: { value: '0' } })
    fireEvent.change(updated[1]!, { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add reviewed markers' }))
    expect(set).toHaveBeenCalledWith({
      ...picture,
      markers: [
        { frame: 0, kind: 'Scene', name: 'Gemini · Opening' },
        picture.markers[0],
        { frame: RATE, kind: 'Scene', name: 'Gemini · Reveal' },
      ],
    })
    expect(screen.getByRole('status').textContent).toContain('Added 2 markers. Existing markers kept.')
    fireEvent.click(screen.getByRole('button', { name: 'Insert cues into request' }))
    expect(suggest).toHaveBeenCalledWith('0 s Opening, 1 s Reveal')
    fireEvent.click(screen.getByRole('button', { name: 'Discard cues' }))
    expect(screen.queryByText(/scene estimates/)).toBeNull()
  })

  it('falls back to sampled frames when Gemini is unavailable', async () => {
    let calls = 0
    const send = vi.fn(async (body: string) => {
      const payload = JSON.parse(body) as { id: string; kind?: string }
      calls++
      if (payload.kind === 'video') return response({ id: payload.id, error: 'provider' }, 502)
      return response({ id: payload.id, proposal: [{ frame: 0, name: 'Sampled' }] })
    })
    const picture = makePicture()
    render(<Media controls={{ picture, set: vi.fn() } as never} send={send} suggest={() => {}} />)
    fireEvent.click(screen.getByLabelText(/If Gemini fails/))
    fireEvent.click(screen.getByRole('button', { name: 'Send MP4 including soundtrack to Gemini' }))
    await screen.findByText('Luna frames scene estimates · review against picture')
    expect(calls).toBe(2)
    const fallbackCall = bodyOf(send.mock.calls[1]![0])
    expect(fallbackCall.kind).toBe('frames')
    expect(fallbackCall.images!.length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('Sampled (s)')).toBeTruthy()
  })

  it('cancels an upload and shows the manual-marker fallback for unsupported pictures', async () => {
    const send = vi.fn((_body: string, signal: AbortSignal) => {
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    })
    const picture = makePicture({
      file: new File([new Uint8Array(4)], 'still.png', { type: 'image/png' }),
    })
    render(<Media controls={{ picture, set: vi.fn() } as never} send={send} suggest={() => {}} />)
    expect(screen.getByText('Keep manual markers or choose an MP4 up to 3 MB.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Send MP4/ })).toBeNull()

    const mp4 = makePicture()
    cleanup()
    render(<Media controls={{ picture: mp4, set: vi.fn() } as never} send={send} suggest={() => {}} />)
    fireEvent.click(screen.getByRole('button', { name: 'Send MP4 including soundtrack to Gemini' }))
    await screen.findByRole('button', { name: 'Cancel upload' })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel upload' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel upload' })).toBeNull())
  })
})
