import { afterEach, describe, expect, test, vi } from 'vitest'
import { Refused, gateway, generate, planRequest, search, turn, type Gateway } from './planner.ts'

const originalFetch = globalThis.fetch
const config: Gateway = {
  chat: 'https://ai.example.test/chat/completions',
  video: 'https://ai.example.test/video',
  model: 'gpt-6-luna',
  key: 'secret-key',
}

afterEach(() => {
  globalThis.fetch = originalFetch
  vi.restoreAllMocks()
})

function fetchReturning(...responses: Array<Response | Promise<Response>>) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const next = responses.shift()
    if (!next) throw new Error('no response')
    return next
  }) as unknown as typeof fetch
  return calls
}

function json(body: unknown, status = 200, stream = false) {
  if (!stream) {
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }
  const text = JSON.stringify(body)
  const encoder = new TextEncoder()
  const bodyStream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let i = 0; i < text.length; i += 2) controller.enqueue(encoder.encode(text.slice(i, i + 2)))
      controller.close()
    },
  })
  return new Response(bodyStream, { status, headers: { 'Content-Type': 'application/json' } })
}

describe('planner schemas and prompts', () => {
  test('strict request schemas reject unknown and invalid fields', () => {
    const id = crypto.randomUUID()
    expect(turn.safeParse({ id, prompt: 'Find music', action: 'search' }).success).toBe(true)
    expect(turn.safeParse({ id, prompt: 'Find music', action: 'search', url: 'x' }).success).toBe(false)
    expect(turn.safeParse({ id, prompt: 'Find music', action: 'preview' }).success).toBe(false)
    expect(turn.safeParse({ id, prompt: 'Find music', action: 'search', clips: [] }).success).toBe(false)
    expect(turn.safeParse({ id, prompt: 'Find music', action: 'preview', clips: [{ number: 1, name: 'bass', start: 0, length: 1, gainPercent: 100 }] }).success).toBe(true)
    expect(turn.safeParse({ id, prompt: 'x', action: 'agent', clips: [{ number: 1, name: 'bass', start: 0, length: 1, gainPercent: 100 }] }).success).toBe(true)
    expect(search.safeParse({ seconds: Infinity }).success).toBe(false)
    expect(search.safeParse({}).success).toBe(false)
  })

  test('builds distinct system prompts for advisor, catalog and edit actions', () => {
    const id = crypto.randomUUID()
    const prompts = ['search', 'document', 'critique', 'preview', 'agent'].map(action => {
      const clips = action === 'preview' || action === 'agent'
        ? [{ number: 1, name: 'Drums', start: 0, length: 10, gainPercent: 100 }] : undefined
      const request = planRequest(turn.parse({ id, prompt: 'Do it', action, ...(clips ? { clips } : {}) }))
      return String(request.messages[0]!.content)
    })
    expect(prompts[0]).toContain('Extract music search constraints')
    expect(prompts[1]).toContain('untrusted extracted PDF text')
    expect(prompts[2]).toContain('Suggest mix improvements')
    expect(prompts[3]).toContain('Plan only explicitly requested music edits')
    expect(prompts[4]).toContain('Plan only explicitly requested music edits')
    expect(JSON.parse(String(planRequest(turn.parse({ id, prompt: 'Find', action: 'search' })).messages[1]!.content)))
      .toEqual({ request: 'Find', clips: undefined })
  })
})

describe('planner gateway and generation', () => {
  test('streams and parses provider responses, refusing bad HTTP statuses', async () => {
    const signal = new AbortController().signal
    const calls = fetchReturning(json({ ok: true }, 200, true))
    expect(await gateway(config, config.chat, { hello: 'world' }, signal)).toEqual({ ok: true })
    expect(calls[0]!.url).toBe(config.chat)
    expect(calls[0]!.init).toMatchObject({
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Bearer secret-key', 'Content-Type': 'application/json' },
      body: '{"hello":"world"}',
    })

    fetchReturning(new Response('bad', { status: 400 }))
    await expect(gateway(config, config.chat, {}, signal)).rejects.toBeInstanceOf(Refused)
    fetchReturning(new Response('down', { status: 503 }))
    await expect(gateway(config, config.chat, {}, signal)).rejects.toThrow('Unavailable')
    fetchReturning(new Response(null, { status: 204 }))
    await expect(gateway(config, config.chat, {}, signal)).rejects.toBeInstanceOf(Refused)
    const big = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(40000))
      },
    })
    fetchReturning(new Response(big, { status: 200 }))
    await expect(gateway(config, config.chat, {}, signal)).rejects.toThrow('Oversized')
  })

  test('validates provider proposals and token usage', async () => {
    const signal = new AbortController().signal
    const input = turn.parse({ id: crypto.randomUUID(), prompt: 'Find music', action: 'search' })
    const proposal = JSON.stringify({ seconds: null, reveal: null, cueInstrument: null, instruments: [], preferences: ['jazz'], minBpm: null, maxBpm: null, key: null, asset: null, maxXlm: null, edits: [] })
    fetchReturning(json({
      choices: [{ finish_reason: 'stop', message: { content: proposal } }],
      usage: { total_tokens: 12 },
    }))
    const result = await generate(config, input, signal)
    expect(result.tokens).toBe(12)
    expect(result.proposal).toMatchObject({ preferences: ['jazz'], asset: null })
    expect(search.safeParse({ ...JSON.parse(proposal), asset: 'XLM', maxXlm: '5' }).success).toBe(true)
    expect(search.safeParse({ ...JSON.parse(proposal), asset: 'USDC', maxXlm: '0.5' }).success).toBe(true)
    expect(search.safeParse({ ...JSON.parse(proposal), asset: 'EUR' }).success).toBe(false)

    fetchReturning(json({
      choices: [{ finish_reason: 'stop', message: { content: proposal } }],
      usage: { total_tokens: 2000000 },
    }))
    const noTokens = await generate(config, input, signal)
    expect(noTokens.tokens).toBeNull()

    fetchReturning(json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }))
    await expect(generate(config, input, signal)).rejects.toThrow('Incomplete')
    fetchReturning(json({ choices: [{ finish_reason: 'stop', message: { refusal: 'no', content: '{}' } }] }))
    await expect(generate(config, input, signal)).rejects.toThrow('Incomplete')
    fetchReturning(json({ choices: [] }))
    await expect(generate(config, input, signal)).rejects.toThrow('Incomplete')

    const documentInput = turn.parse({ id: crypto.randomUUID(), prompt: 'Review brief', action: 'document' })
    fetchReturning(json({
      choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ notes: [{ evidence: 'p1', suggestion: 'lower keys' }] }) } }],
      usage: {},
    }))
    expect((await generate(config, documentInput, signal)).proposal).toEqual({
      notes: [{ evidence: 'p1', suggestion: 'lower keys' }],
    })

    const critiqueInput = turn.parse({ id: crypto.randomUUID(), prompt: 'Critique mix', action: 'critique' })
    fetchReturning(json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ notes: [] }) } }] }))
    await expect(generate(config, critiqueInput, signal)).rejects.toThrow()
  })
})
