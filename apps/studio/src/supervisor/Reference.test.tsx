// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const workers = vi.hoisted(() => [] as Array<{
  onmessage: ((event: { data: unknown }) => void) | null
  onerror: (() => void) | null
  posted: unknown[]
  terminated: number
  postMessage(message: unknown, transfer: Transferable[]): void
  terminate(): void
}>)

vi.mock('./matchWorker?worker', () => ({
  default: class {
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: (() => void) | null = null
    posted: unknown[] = []
    terminated = 0
    constructor() {
      workers.push(this as never)
    }
    postMessage(message: unknown) {
      this.posted.push(message)
    }
    terminate() {
      this.terminated++
    }
  },
}))

import { Reference } from './Reference'

const originalAudio = globalThis.OfflineAudioContext
let decoded: { duration: number; numberOfChannels: number; length: number; getChannelData: () => Float32Array }
beforeEach(() => {
  workers.length = 0
  decoded = {
    duration: 10,
    numberOfChannels: 2,
    length: 4,
    getChannelData: () => new Float32Array([0.25, 0.5, 0.75, 1]),
  }
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = vi.fn(async () => decoded)
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  if (originalAudio) globalThis.OfflineAudioContext = originalAudio
})

function audioFile(name = 'ref.wav', size?: number) {
  const bytes = new Uint8Array(size ?? 16)
  return new File([bytes], name, { type: 'audio/wav' })
}

describe('Reference', () => {
  it('matches local audio with worker scores and handles worker and validation failures', async () => {
    const rank = vi.fn()
    render(<Reference rank={rank} />)
    fireEvent.click(screen.getByRole('button', { name: 'Match local audio' }))
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    const file = audioFile()
    fireEvent.change(input, { target: { files: [file] } })
    expect(screen.getByText('ref.wav')).toBeTruthy()
    expect(screen.getByText('Audio selected locally')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Match on device' }))
    expect(screen.getByText('Preparing local audio similarity…')).toBeTruthy()
    const worker = workers.at(-1)!
    await waitFor(() => expect(worker.posted).toHaveLength(1))
    expect(worker.posted[0]).toBeInstanceOf(Float32Array)
    expect(screen.getByRole('button', { name: 'Cancel match' })).toBeTruthy()
    await act(async () => {
      worker.onmessage!({ data: { scores: [['stem-1', 0.9], ['stem-2', 0.25]] } })
    })
    expect(rank).toHaveBeenCalledWith(new Map([['stem-1', 0.9], ['stem-2', 0.25]]))
    expect(screen.getByRole('status').textContent).toContain('Similarity ready for 2 previews.')
    expect(worker.terminated).toBe(1)

    rank.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Match on device' }))
    await waitFor(() => expect(workers.at(-1)!.posted).toHaveLength(1))
    await act(async () => {
      workers.at(-1)!.onmessage!({ data: { error: true } })
    })
    expect(rank).toHaveBeenLastCalledWith()
    expect(screen.getByRole('status').textContent).toContain('Audio match unavailable.')

    fireEvent.click(screen.getByRole('button', { name: 'Match on device' }))
    await waitFor(() => expect(workers.at(-1)!.posted).toHaveLength(1))
    await act(async () => {
      workers.at(-1)!.onerror!()
    })
    expect(screen.getByRole('status').textContent).toContain('Audio match unavailable.')

    decoded = { ...decoded, duration: 121 }
    fireEvent.click(screen.getByRole('button', { name: 'Match on device' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Audio match unavailable.'))

    decoded = { ...decoded, duration: 10, numberOfChannels: 3 }
    fireEvent.click(screen.getByRole('button', { name: 'Match on device' }))
    await waitFor(() => expect(rank).toHaveBeenLastCalledWith())

    fireEvent.click(screen.getByRole('button', { name: 'Remove reference' }))
    expect(screen.getByText('Reference up to 120 seconds')).toBeTruthy()
  })

  it('keeps the local file when a running match is dismissed and releases its worker', async () => {
    const rank = vi.fn()
    render(<Reference rank={rank} />)
    const open = () => fireEvent.click(screen.getByRole('button', { name: 'Match local audio' }))
    open()
    fireEvent.change(document.querySelector('input[type=file]')!, { target: { files: [audioFile()] } })
    fireEvent.click(screen.getByRole('button', { name: 'Match on device' }))
    await waitFor(() => expect(workers[0]?.posted).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(workers[0]?.terminated).toBeGreaterThan(0)
    expect(rank).not.toHaveBeenCalled()
    open()
    expect(screen.getByText('ref.wav')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Match canceled')
  })

  it('cancels an in-flight match and rejects oversized files', async () => {
    const rank = vi.fn()
    const { unmount } = render(<Reference rank={rank} />)
    fireEvent.click(screen.getByRole('button', { name: 'Match local audio' }))
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    fireEvent.change(input, { target: { files: [audioFile('big.wav', 25 * 1024 * 1024)] } })
    fireEvent.click(screen.getByRole('button', { name: 'Match on device' }))
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('Audio match unavailable.'))
    expect(workers.at(-1)!.terminated).toBeGreaterThanOrEqual(1)

    // Cancel while the worker is pending.
    let resolveDecode: (value: typeof decoded) => void = () => {}
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        decodeAudioData = vi.fn(() => new Promise<typeof decoded>((resolve) => (resolveDecode = resolve)))
      },
    )
    const current = document.querySelector<HTMLInputElement>('input[type="file"]')!
    fireEvent.change(current, { target: { files: [audioFile('small.wav')] } })
    fireEvent.click(screen.getByRole('button', { name: 'Match on device' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel match' })).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Cancel match' }))
    await act(async () => resolveDecode(decoded))
    expect(rank).toHaveBeenLastCalledWith()
    unmount()
  })
})
