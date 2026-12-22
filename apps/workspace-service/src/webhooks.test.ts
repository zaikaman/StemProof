import type postgres from 'postgres'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { dispatch, startWebhooks, webhookConfig } from './webhooks.ts'

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
  vi.useRealTimers()
})

function config(overrides: Record<string, string> = {}) {
  return webhookConfig({
    STEMPROOF_WEBHOOK_URL: 'https://hooks.example.test/event',
    STEMPROOF_WEBHOOK_SECRET: 's'.repeat(32),
    ...overrides,
  })!
}

function fakeSql(rows: unknown[][]) {
  const queries: Array<{ text: string; values: unknown[] }> = []
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?')
    queries.push({ text, values })
    if (text.includes('with pending')) return rows.shift() ?? []
    return []
  }) as unknown as postgres.Sql
  return { sql, queries }
}

describe('webhook configuration', () => {
  test('requires both URL and secret and validates the destination', () => {
    expect(webhookConfig({})).toBeUndefined()
    const valid = webhookConfig({
      STEMPROOF_WEBHOOK_URL: 'https://hooks.example.test/event',
      STEMPROOF_WEBHOOK_SECRET: 's'.repeat(32),
    })
    expect(valid).toMatchObject({ url: 'https://hooks.example.test/event', secret: 's'.repeat(32) })
    expect(valid?.destination).toMatch(/^[a-f0-9]{64}$/)
    for (const bad of [
      { STEMPROOF_WEBHOOK_URL: 'http://hooks.example.test', STEMPROOF_WEBHOOK_SECRET: 's'.repeat(32) },
      { STEMPROOF_WEBHOOK_URL: 'https://user@hooks.example.test', STEMPROOF_WEBHOOK_SECRET: 's'.repeat(32) },
      { STEMPROOF_WEBHOOK_URL: 'https://hooks.example.test?a=1', STEMPROOF_WEBHOOK_SECRET: 's'.repeat(32) },
      { STEMPROOF_WEBHOOK_URL: 'https://hooks.example.test#a', STEMPROOF_WEBHOOK_SECRET: 's'.repeat(32) },
      { STEMPROOF_WEBHOOK_URL: 'https://hooks.example.test', STEMPROOF_WEBHOOK_SECRET: 'short' },
      { STEMPROOF_WEBHOOK_URL: 'https://hooks.example.test', STEMPROOF_WEBHOOK_SECRET: 's'.repeat(31) + ' ' },
      { STEMPROOF_WEBHOOK_SECRET: 's'.repeat(32) },
    ]) expect(() => webhookConfig(bad), JSON.stringify(bad)).toThrow(/webhook/i)
  })
})

describe('webhook dispatch', () => {
  test('signs deliveries, deletes successes and retries failed responses', async () => {
    const { sql, queries } = fakeSql([
      [
        { id: 'a', event: { schema: 'stemproof/event/1', id: 'e1' }, attempts: 1 },
        { id: 'b', event: { schema: 'stemproof/event/1', id: 'e2' }, attempts: 8 },
      ],
    ])
    const sends: Array<{ url: string; init: RequestInit }> = []
    const responses = [
      new Response('ok', { status: 200 }),
      new Response('fail', { status: 500 }),
    ]
    const send = vi.fn(async (url: string, init: RequestInit) => {
      sends.push({ url, init })
      return responses.shift()!
    })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await dispatch(sql, config(), new AbortController().signal, send as unknown as typeof fetch)
    expect(sends).toHaveLength(2)
    expect(sends[0]!.url).toBe('https://hooks.example.test/event')
    const headers = sends[0]!.init.headers as Record<string, string>
    expect(headers['content-type']).toBe('application/json')
    expect(headers['stemproof-signature']).toMatch(/^v1=[a-f0-9]{64}$/)
    expect(headers['stemproof-timestamp']).toMatch(/^\d+$/)
    expect(JSON.parse(String(sends[0]!.init.body))).toEqual({ schema: 'stemproof/event/1', id: 'e1' })

    const texts = queries.map(q => q.text)
    expect(texts.some(text => text.includes('delete from webhook_outbox'))).toBe(true)
    expect(texts.some(text => text.includes('update webhook_outbox set due'))).toBe(true)
    expect(error).toHaveBeenCalledWith('Webhook delivery exhausted', 'b')
  })

  test('leaves transport failures for retry and supports response streams', async () => {
    const { sql } = fakeSql([[{ id: 'c', event: { id: 'e3' }, attempts: 2 }]])
    const send = vi.fn(async () => {
      throw new Error('offline')
    })
    await dispatch(sql, config(), new AbortController().signal, send as unknown as typeof fetch)
    expect(send).toHaveBeenCalledTimes(1)

    const streamed = fakeSql([[{ id: 'd', event: { id: 'e4' }, attempts: 1 }]])
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('ignored'))
        controller.close()
      },
    })
    await dispatch(streamed.sql, config(), new AbortController().signal,
      vi.fn(async () => new Response(body, { status: 200 })) as unknown as typeof fetch)
  })

  test('starts a background tick loop and reports queue outages', async () => {
    vi.useFakeTimers()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = (async () => {
      throw new Error('down')
    }) as unknown as postgres.Sql
    const controller = new AbortController()
    startWebhooks(failing, config(), controller.signal)
    await vi.advanceTimersByTimeAsync(3000)
    expect(error).toHaveBeenCalledWith('Webhook queue unavailable')
    controller.abort()
    await vi.advanceTimersByTimeAsync(3000)
  })
})
