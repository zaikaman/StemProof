import { exampleSource } from '../../../../scripts/example-source.ts'
// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'

const originalFetch = globalThis.fetch
let mode: 'normal' | 'missing' | 'empty' | 'corrupt-mix' | 'oversize' | 'hang' = 'normal'
let releaseHang: (() => void) | undefined

function serve(input: RequestInfo | URL): Promise<Response> {
  const url = input instanceof URL ? input.href : typeof input === 'string' ? input : input.url
  if (mode === 'hang' && url.includes('audio/bass.wav')) {
    return new Promise<Response>((resolve) => {
      releaseHang = () => resolve(new Response('', { status: 500 }))
    })
  }
  if (url.includes('stemproof_bg.wasm')) {
    return Promise.resolve(new Response(readFileSync('generated/stemproof_bg.wasm'), {
      status: 200, headers: { 'content-type': 'application/octet-stream' },
    }))
  }
  const marker = url.indexOf('/examples/')
  const path = marker >= 0 ? decodeURIComponent(url.slice(marker + '/examples/'.length)) : ''
  if (mode === 'missing' && path === 'audio/mix.wav') return Promise.resolve(new Response('no', { status: 404 }))
  if (mode === 'empty' && path === 'audio/mix.wav') return Promise.resolve(new Response(null, { status: 204 }))
  if (mode === 'corrupt-mix' && path === 'audio/mix.wav') return Promise.resolve(new Response('wrong bytes', { status: 200 }))
  if (mode === 'oversize' && path === 'audio/mix.wav') {
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= 41) {
          controller.close()
          return
        }
        sent++
        controller.enqueue(chunk)
      },
    })
    return Promise.resolve(new Response(body, { status: 200 }))
  }
  try {
    return Promise.resolve(new Response(readFileSync('fixtures/' + exampleSource(path)), { status: 200 }))
  } catch {
    return Promise.resolve(new Response('missing', { status: 404 }))
  }
}

beforeEach(() => {
  mode = 'normal'
  releaseHang = undefined
  globalThis.fetch = serve as unknown as typeof fetch
})

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

describe('demo fixtures', () => {
  test('resolves demo base, orders, parts and loads verified files', async () => {
    const fixtures = await import('./Fixtures')
    expect(fixtures.demoBase.href).toMatch(/\/$/)
    expect(fixtures.epoch).toBeTruthy()
    expect(fixtures.orders).toHaveLength(2)
    expect(fixtures.parts).toHaveLength(3)

    const signal = new AbortController().signal
    const first = await fixtures.checkedFile('audio/drums.wav', signal)
    expect(first.pcm).toBeInstanceOf(Int16Array)
    expect(first.pcm!.length).toBeGreaterThan(0)
    const cached = await fixtures.checkedFile('audio/drums.wav', signal)
    expect(cached.file).toBe(first.file)

    const brief = await fixtures.checkedFile('briefs/a.json', signal)
    expect(brief.pcm).toBeUndefined()
    expect(brief.file.type).toBe('application/octet-stream')

    const core = await fixtures.loadComparisonCore(signal)
    expect(Object.keys(core).sort()).toEqual(['alternate', 'brief', 'policy', 'validators', 'wav-a', 'wav-b'])
    expect(core['wav-a'].name).toBe('a.wav')
    expect(core.brief.name).toBe('a.json')
    const extras = await fixtures.loadScenarioExtras(signal)
    expect(extras.recut.name).toBe('recut.wav')
    const all = await fixtures.loadComparison(signal)
    expect(all.recut.name).toBe('recut.wav')
    expect(all['wav-b'].name).toBe('b.wav')
  })

  test('rejects unknown, missing, empty and corrupted downloads', async () => {
    const fixtures = await import('./Fixtures')
    const signal = new AbortController().signal
    await expect(fixtures.checkedFile('missing.wav', signal)).rejects.toThrow('Unknown demo file.')

    mode = 'missing'
    await expect(fixtures.checkedFile('audio/mix.wav', signal)).rejects.toThrow('Demo file unavailable.')
    mode = 'empty'
    await expect(fixtures.checkedFile('audio/mix.wav', signal)).rejects.toThrow('Demo file unavailable.')
    mode = 'corrupt-mix'
    await expect(fixtures.checkedFile('audio/mix.wav', signal)).rejects.toThrow('Demo checksum mismatch.')
    mode = 'oversize'
    await expect(fixtures.checkedFile('audio/mix.wav', signal)).rejects.toThrow('Oversize demo file.')
  })

  test('handles pre-aborted and aborted downloads', async () => {
    const fixtures = await import('./Fixtures')
    const aborted = new AbortController()
    aborted.abort(new Error('already stopped'))
    await expect(fixtures.checkedFile('audio/bass.wav', aborted.signal)).rejects.toThrow('already stopped')

    mode = 'hang'
    const controller = new AbortController()
    const pending = fixtures.checkedFile('audio/bass.wav', controller.signal)
    await new Promise(resolve => setTimeout(resolve, 5))
    controller.abort(new Error('stop now'))
    await expect(pending).rejects.toThrow('stop now')
    releaseHang?.()
  })
})
