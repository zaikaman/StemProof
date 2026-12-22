import { afterEach, describe, expect, it, vi } from 'vitest'
import { Unavailable, reviewRequest, fetchReview, postComment, submitDecision } from './clientReviews'

const token = 'a'.repeat(43)

const originalFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = originalFetch
})

function recordFetch(response: Response) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    return response
  }) as typeof fetch
  return calls
}

describe('review requests', () => {
  it('rejects tokens that cannot exist', async () => {
    await expect(reviewRequest('short')).rejects.toBeInstanceOf(Unavailable)
    await expect(reviewRequest('a'.repeat(44))).rejects.toBeInstanceOf(Unavailable)
  })

  it('maps unreachable links and bad requests to readable errors', async () => {
    recordFetch(new Response(null, { status: 404 }))
    await expect(reviewRequest(token)).rejects.toBeInstanceOf(Unavailable)
    recordFetch(new Response(null, { status: 410 }))
    await expect(reviewRequest(token)).rejects.toBeInstanceOf(Unavailable)
    recordFetch(new Response(null, { status: 400 }))
    await expect(reviewRequest(token)).rejects.toThrow(/Check your name and message/)
    recordFetch(new Response(null, { status: 500 }))
    await expect(reviewRequest(token)).rejects.toThrow(/Could not reach the review/)
  })

  it('sends optional bodies and signals and parses JSON responses', async () => {
    const calls = recordFetch(new Response(JSON.stringify({ ok: true }), { status: 200 }))
    const controller = new AbortController()
    expect(await (await reviewRequest(token, '/comments', { body: 'x' }, { signal: controller.signal })).json()).toEqual({ ok: true })
    expect(calls[0]!.url).toBe('/api/v2/reviews/' + token + '/comments')
    expect(calls[0]!.init?.method).toBe('POST')
    expect(calls[0]!.init?.body).toBe('{"body":"x"}')
    expect(calls[0]!.init?.signal).toBe(controller.signal)
    expect(calls[0]!.init?.cache).toBe('no-store')

    const plain = recordFetch(new Response(JSON.stringify({ id: 'r1' }), { status: 200 }))
    expect(await fetchReview(token)).toEqual({ id: 'r1' })
    expect(plain[0]!.init?.method).toBeUndefined()

    recordFetch(new Response(JSON.stringify({ id: 'c1' }), { status: 200 }))
    expect(await postComment(token, { versionId: 'v', timestampMs: 1, authorName: 'A', body: 'hi' })).toEqual({ id: 'c1' })

    recordFetch(new Response(JSON.stringify({ signed: true }), { status: 200 }))
    expect(await submitDecision(token, { payload: 'x' } as never)).toEqual({ signed: true })
  })
})
