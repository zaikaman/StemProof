import { afterEach, describe, expect, test, vi } from 'vitest'
import { ask, capabilities } from './client'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

function json(status: number, body: unknown, headers: Record<string, string> = { 'content-type': 'application/json' }) {
  return new Response(JSON.stringify(body), { status, headers })
}

describe('supervisor client', () => {
  test('checks capabilities, guest session and diagnostics', async () => {
    const signal = new AbortController().signal
    const calls: Array<{ url: string; init: RequestInit }> = []
    const responses = [
      json(200, { enabled: true, guest: 'guest-1' }),
      json(200, { enabled: false, diagnostic: 'Not configured' }),
      new Response('html', { status: 200, headers: { 'content-type': 'text/html' } }),
      json(500, { error: 'down' }),
      json(404, { error: 'missing' }),
    ]
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} })
      return responses.shift()!
    }) as unknown as typeof fetch

    expect(await capabilities('', signal)).toBe('guest-1')
    expect(calls[0]!.url).toBe('/api/v3/supervisor/capabilities')
    expect(calls[0]!.init.headers).toEqual({})
    expect(calls[0]!.init.cache).toBe('no-store')
    expect(calls[0]!.init.credentials).toBe('omit')
    expect(calls[0]!.init.redirect).toBe('error')

    await expect(capabilities('existing-guest', signal)).rejects.toThrow('Not configured')
    expect(calls[1]!.init.headers).toEqual({ 'X-Supervisor-Session': 'existing-guest' })

    await expect(capabilities('', signal)).rejects.toThrow('Supervisor is unavailable.')
    await expect(capabilities('', signal)).rejects.toThrow('Supervisor is unavailable.')
    await expect(capabilities('', signal)).rejects.toThrow(/running catalog lacks Supervisor|lacks Supervisor/)
  })

  test('sends turns through the cloud or fetch and validates matching ids', async () => {
    const signal = new AbortController().signal
    const sent: Array<{ body: unknown; signal: AbortSignal; url: string }> = []
    const proposals = [
      json(200, { id: 'fixed', proposal: { action: 'search' } }),
      json(200, { id: 'other', proposal: { action: 'wrong-id' } }),
      json(400, { id: 'fixed', error: 'quota' }),
      json(429, { id: 'fixed', error: 'unknown-code' }),
      json(500, { id: 'fixed' }),
    ]
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      sent.push({ url: String(url), body: JSON.parse(String(init?.body)), signal: init?.signal as AbortSignal })
      return proposals.shift()!
    }) as unknown as typeof fetch
    vi.spyOn(crypto, 'randomUUID').mockReturnValue('fixed' as `${string}-${string}-${string}-${string}-${string}`)

    expect(await ask({ prompt: 'find drums' }, signal, 'guest-9')).toEqual({ action: 'search' })
    expect(sent[0]!.url).toBe('/api/v3/supervisor/turn')
    expect(sent[0]!.body).toEqual({ prompt: 'find drums', id: 'fixed' })
    await expect(ask({ prompt: 'x' }, signal, 'guest-9')).rejects.toThrow('Could not complete the request. Try again.')
    await expect(ask({ prompt: 'x' }, signal, 'guest-9')).rejects.toThrow('Daily allowance used. Try after midnight UTC.')
    await expect(ask({ prompt: 'x' }, signal, 'guest-9')).rejects.toThrow('Could not complete the request. Try again.')
    await expect(ask({ prompt: 'x' }, signal, 'guest-9')).rejects.toThrow('Could not complete the request. Try again.')

    const cloudSend = vi.fn(async (body: string, abort: AbortSignal) => {
      expect(abort).toBe(signal)
      expect(JSON.parse(body)).toEqual({ prompt: 'from cloud', id: 'fixed' })
      return json(200, { id: 'fixed', proposal: { ok: true } })
    })
    expect(await ask({ prompt: 'from cloud' }, signal, 'guest', cloudSend)).toEqual({ ok: true })
  })
})
