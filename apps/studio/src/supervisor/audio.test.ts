import { afterEach, expect, test, vi } from 'vitest'
import type { Session } from '../audio/arrange'

const controls = vi.hoisted(() => ({
  validate: vi.fn(),
  loadWasmModule: vi.fn(),
  workers: [] as Array<{
    posted: unknown[]
    terminated: number
    onmessage: ((event: { data: unknown }) => void) | null
    onerror: (() => void) | null
    postMessage(message: unknown, transfer: Transferable[]): void
    terminate(): void
  }>,
}))

vi.mock('./selection', () => ({ validate: controls.validate }))
vi.mock('@stemproof/wasm-source', () => ({ loadWasmModule: controls.loadWasmModule }))
vi.mock('../audio/arrangeWorker?worker&inline', () => ({
  default: class Worker {
    posted: unknown[] = []
    terminated = 0
    onmessage: ((event: { data: unknown }) => void) | null = null
    onerror: (() => void) | null = null
    constructor() {
      controls.workers.push(this)
    }
    postMessage(message: unknown) {
      this.posted.push(message)
    }
    terminate() {
      this.terminated++
    }
  },
}))

import { render } from './audio'

const session = {
  sources: [], tracks: [], clips: [],
} as unknown as Session

afterEach(() => {
  controls.workers.length = 0
  vi.clearAllMocks()
})

test('render resolves rendered audio and rejects worker, cancellation and validation failures', async () => {
  controls.validate.mockReturnValue({ recipe: new Uint8Array([1]), packed: new Uint8Array([2]) })
  controls.loadWasmModule.mockResolvedValue({ module: true })

  const promise = render(session, new AbortController().signal)
  await Promise.resolve()
  await Promise.resolve()
  const worker = controls.workers.at(-1)!
  expect(worker.posted[0]).toMatchObject({ module: { module: true }, recipe: new Uint8Array([1]), packed: new Uint8Array([2]) })
  worker.onmessage!({ data: { wav: new Uint8Array([3]) } })
  const blob = await promise
  expect(await blob.arrayBuffer()).toEqual(new Uint8Array([3]).buffer)
  expect(worker.terminated).toBe(1)

  const failed = render(session, new AbortController().signal)
  await Promise.resolve()
  await Promise.resolve()
  controls.workers.at(-1)!.onmessage!({ data: { error: 'render failed' } })
  await expect(failed).rejects.toThrow('render failed')

  const errored = render(session, new AbortController().signal)
  await Promise.resolve()
  await Promise.resolve()
  controls.workers.at(-1)!.onerror!()
  await expect(errored).rejects.toThrow('Could not render this preview.')

  const controller = new AbortController()
  const aborted = render(session, controller.signal)
  await Promise.resolve()
  await Promise.resolve()
  controller.abort()
  await expect(aborted).rejects.toThrow()

  const preAborted = new AbortController()
  preAborted.abort()
  await expect(render(session, preAborted.signal)).rejects.toThrow()

  controls.validate.mockImplementation(() => {
    throw Error('invalid session')
  })
  const browser = new AbortController()
  await expect(render(session, browser.signal)).rejects.toThrow('invalid session')
})
