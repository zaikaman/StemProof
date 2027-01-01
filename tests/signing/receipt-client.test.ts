import { beforeAll, expect, test, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { initSync } from '@stemproof/generated/stemproof.js'
import { ReceiptClient, MAX_PROOF } from '../../apps/studio/src/receipts/client'

beforeAll(() => { initSync({ module: readFileSync('generated/stemproof_bg.wasm') }) })
const base = 'http://127.0.0.1:8787'
const profile = 'testnet-123'
const hash = 'ab'.repeat(32)
const pending = { profile, txHash: hash, state: 'pending_rpc', ledger: null, reason: null, retryAfterSeconds: null }

test('registration is a bodyless PUT, with a bound hash and no credentials or redirects', async () => {
  const transport = vi.fn(async () => Response.json(pending, { status: 202 }))
  const client = new ReceiptClient(base, transport)
  await expect(client.register(profile, hash)).resolves.toEqual(pending)
  expect(transport).toHaveBeenCalledWith(base + '/v1/receipts/' + profile + '/' + hash,
    {method:'PUT', credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store', redirect:'error', signal:expect.any(AbortSignal)})
  await expect(client.register('../oops', hash)).rejects.toThrow()
  await expect(client.register(profile, hash.toUpperCase())).rejects.toThrow()
  expect(transport).toHaveBeenCalledTimes(1)
  expect(() => new ReceiptClient('http://not-loopback.example')).toThrow()
})

test('never accept an uncertain or contradictory registration', async () => {
  for (const bad of [{ ...pending, state: 'ready' }, { ...pending, ledger: 12 },
    { ...pending, txHash: '00'.repeat(32) }, { ...pending, profile: 'elsewhere' },
    { ...pending, extra: false }, { ...pending, retryAfterSeconds: 0 }, { ...pending, reason:'blocked' },
    { ...pending, ledger: undefined }]) {
    const client = new ReceiptClient(base, async () => Response.json(bad, { status: 202 }))
    await expect(client.register(profile, hash)).rejects.toThrow()
  }
  const duplicateStateBody = '{"state":"available",' + JSON.stringify(pending).slice(1)
  for (const response of [Response.json(pending), new Response(duplicateStateBody,
    {status:202, headers:{'content-type':'application/json'}})]) {
    await expect(new ReceiptClient(base, async () => response).register(profile, hash)).rejects.toThrow()
  }
  const offline = new ReceiptClient(base, async () => { throw new Error('Lost response') })
  await expect(offline.register(profile, hash)).rejects.toThrow()
})

test('check status and respect service throttling', async () => {
  const waiting = {...pending, ledger:123, state:'waiting_archive', retryAfterSeconds:120}
  const client = new ReceiptClient(base, async () => Response.json(waiting))
  await expect(client.status(profile, hash)).resolves.toEqual(waiting)
  const blocked = {...pending, state:'blocked', reason:'unobserved'}
  await expect(new ReceiptClient(base, async () => Response.json(blocked, {status:409})).register(profile,hash)).resolves.toEqual(blocked)
  const retry = new ReceiptClient(base, async () => new Response(null, {status:429, headers:{'retry-after':'200'}}))
  await expect(retry.status(profile, hash)).rejects.toMatchObject({status:429, retryAfterSeconds:200})
})

test('bound streamed bytes even with missing or dishonest content length and allow cancellation', async () => {
  for (const length of [String(MAX_PROOF + 1), '1', '-1', '0', 'bad']) {
    const headers = { 'content-type':'application/json', 'content-length':length }
    const client = new ReceiptClient(base, async () => new Response('{}', {headers}))
    await expect(client.bundle(profile, hash)).rejects.toThrow()
  }
  const chunk = new Uint8Array(1024 * 1024)
  const cancel = vi.fn()
  const stream = new ReadableStream({pull(controller) { controller.enqueue(chunk) }, cancel})
  const oversized = new ReceiptClient(base, async () => new Response(stream, {headers:{'content-type':'application/json'}}))
  await expect(oversized.bundle(profile, hash)).rejects.toThrow()
  expect(cancel).toHaveBeenCalled()
  const client = new ReceiptClient(base, async () => Response.json({}))
  await expect(client.bundle(profile, hash, AbortSignal.abort())).rejects.toThrow()
  await expect(client.bundle(profile, hash)).resolves.toEqual(new TextEncoder().encode('{}'))
})

test('ready checks profile health strictly', async () => {
  await expect(new ReceiptClient(base, async () => Response.json({ ready: true })).ready(profile)).resolves.toBe(true)
  await expect(new ReceiptClient(base, async () => Response.json({ ready: false }, { status: 503 })).ready(profile)).resolves.toBe(false)
  await expect(new ReceiptClient(base, async () => Response.json({ ready: true, extra: 1 })).ready(profile)).resolves.toBe(false)
  await expect(new ReceiptClient(base, async () => { throw new Error('offline') }).ready(profile)).resolves.toBe(false)
  await expect(new ReceiptClient(base).ready('../oops')).rejects.toThrow()
})

