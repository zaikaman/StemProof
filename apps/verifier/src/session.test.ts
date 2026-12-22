import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  loadWasmModule: vi.fn(async () => ({ module: true })),
}))

vi.mock('@stemproof/wasm-source', () => ({ loadWasmModule: mocks.loadWasmModule }))

import { verify } from './session'
import type { Request } from './worker'

const request = { wav: new Uint8Array([1, 2]) } as unknown as Request

function workerHarness(options: { initialized?: boolean; failPost?: boolean } = {}) {
  const worker = {
    onerror: null as (() => void) | null,
    onmessageerror: null as (() => void) | null,
    onmessage: null as ((event: { data: unknown }) => void) | null,
    postMessage: vi.fn(() => {
      if (options.failPost) throw new Error('post failed')
    }),
    terminate: vi.fn(),
  }
  const entry = { worker: worker as never, initialized: options.initialized ?? true }
  const drop = vi.fn()
  return { worker, getWorker: () => entry, drop }
}

afterEach(() => {
  vi.useRealTimers()
  mocks.loadWasmModule.mockReset()
  mocks.loadWasmModule.mockResolvedValue({ module: true })
})

describe('verify worker lifecycle', () => {
  it('times out a silent worker and cancels on abort', async () => {
    vi.useFakeTimers()
    const { worker, getWorker, drop } = workerHarness()
    const pending = verify(request, new AbortController().signal, getWorker, drop)
    const timeout = expect(pending).rejects.toThrow('Review stopped (TIMEOUT)')
    await vi.advanceTimersByTimeAsync(30_000)
    await timeout
    expect(worker.postMessage).toHaveBeenCalled()

    const aborted = new AbortController()
    const second = workerHarness({ initialized: false })
    const cancelled = verify(request, aborted.signal, second.getWorker, second.drop)
    const cancel = expect(cancelled).rejects.toThrow('Review stopped (CANCELLED)')
    aborted.abort()
    await cancel
  })

  it('reports worker send failures', async () => {
    mocks.loadWasmModule.mockRejectedValueOnce(new Error('wasm unavailable'))
    const { getWorker, drop } = workerHarness({ initialized: false })
    await expect(verify(request, new AbortController().signal, getWorker, drop)).rejects.toThrow(
      'Review stopped (WORKER_ERROR)',
    )
    const failing = workerHarness({ failPost: true })
    await expect(verify(request, new AbortController().signal, failing.getWorker, failing.drop)).rejects.toThrow(
      'Review stopped (WORKER_ERROR)',
    )
  })
})
