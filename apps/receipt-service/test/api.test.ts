import { test, expect } from 'vitest'
import { createApi } from '../src/api.ts'
import { database, id, tx, day, bundle, observed } from './fixture.ts'
import { loadConfig } from '../src/config.ts'

const path = '/v1/receipts/' + id + '/' + tx
const origin = 'https://stemproof.vercel.app'
function setup(limit = 100) {
  const { store, open } = database()
  const logs: string[] = []
  let now = 1000
  const app = createApi(store, id, [origin], { limit, now: () => now, log: line => logs.push(line) })
  const put = () => app.request(path, { method: 'PUT' })
  return { store, open, app, put, logs, tick: (ms: number) => { now += ms } }
}

test('empty PUT commits once before RPC visibility, GET exposes status and complete bundle only', async () => {
  const { app, put, store, open } = setup()
  const expected = { profile: id, txHash: tx, state: 'pending_rpc', ledger: null, retryAfterSeconds: null, reason: null }
  expect((await app.request(path)).status).toBe(404)
  expect((await app.request(path + '/bundle')).status).toBe(404)
  const result = await put()
  expect(result.status).toBe(202)
  expect(open().get(id, tx)?.state).toBe('pending_rpc')
  expect(await result.json()).toEqual(expected)
  expect(await (await put()).json()).toEqual(expected)
  expect(await (await app.request(path)).json()).toEqual(expected)
  expect((await app.request(path + '/bundle')).status).toBe(409)
  store.captured(store.claim(1000)!, observed, 1000)
  store.publish(store.claim(1000)!, bundle, 1000)
  expect((await put()).status).toBe(200)
  const proof = await app.request(path + '/bundle')
  expect(proof.headers.get('content-type')).toMatch(/^application\/json/)
  expect(await proof.text()).toEqual(bundle)
})

test('blocked jobs refuse registration except unobserved which starts one new observation window', async () => {
  const { store, put, tick } = setup()
  await put()
  tick(day)
  store.cleanup(day + 1000)
  expect(store.get(id, tx)?.reason).toBe('unobserved')
  expect((await put()).status).toBe(202)
  tick(100)
  expect((await put()).status).toBe(202)
  expect(store.get(id, tx)?.created).toBe(day + 1000)
  store.block(store.claim(day + 1100)!, 'failed', day + 1100)
  const response = await put()
  expect(response.status).toBe(409)
  expect(await response.json()).toMatchObject({ reason: 'failed', state: 'blocked' })
})

test('strict identifiers, methods, origins, bodies, rate limits, retry headers and redacted errors', async () => {
  const { app, put, logs, store, tick } = setup(12)
  const secret = 'private-canary'
  const options = { method: 'OPTIONS', headers: { origin, 'access-control-request-method': 'PUT' } }
  const preflight = await app.request(path, options)
  expect(preflight.status).toBe(204)
  expect(preflight.headers.get('access-control-allow-origin')).toBe(origin)
  expect((await app.request(path, { headers: { origin: 'https://evil.example' } })).status).toBe(403)
  expect((await app.request(path, { method: 'POST' })).status).toBe(405)
  expect((await app.request(path, { method: 'HEAD' })).status).toBe(405)
  expect((await app.request(path + '/bundle', { method: 'PUT' })).status).toBe(405)
  expect((await app.request(path.replace(id, 'missing'))).status).toBe(404)
  expect((await app.request(path.replace(id, '!'))).status).toBe(400)
  expect((await app.request(path.toUpperCase().replace('/V1/RECEIPTS', '/v1/receipts'))).status).toBe(400)
  expect((await app.request(path + '?rpc=' + secret)).status).toBe(400)
  expect((await app.request(path, { method: 'PUT', body: secret, headers: { authorization: secret } })).status).toBe(400)
  expect(store.get(id, tx)).toBeUndefined()
  for (let i = 0; i < 12; i++) await put()
  const throttled = await put()
  expect(throttled.status).toBe(429)
  expect(throttled.headers.get('retry-after')).toBe('60')
  tick(60000)
  store.close()
  const outage = await put()
  expect(outage.status).toBe(503)
  expect(outage.headers.has('retry-after')).toBe(true)
  expect(logs.length).toBeGreaterThan(0)
  expect(JSON.stringify(logs)).not.toContain(secret)
})

test('startup rejects invalid profiles, missing volumes, malformed origins and endpoints', () => {
  const { directory } = database()
  const env = { RECEIPT_PROFILE:id, RECEIPT_ORIGINS:origin, RECEIPT_DATA_DIR:directory, EXNODE_PATH:process.execPath }
  expect(loadConfig(env).profile.profile).toBe(id)
  for (const bad of [{ RECEIPT_PROFILE:'public' }, { RECEIPT_DATA_DIR:directory+'/missing' }, { RECEIPT_ORIGINS:origin+'/wrong' }, { RECEIPT_RPC:'https://evil.example' }]) {
    expect(() => loadConfig({ ...env, ...bad })).toThrow()
  }
})

test('profile readiness endpoint reports store/worker readiness and enforces strict validation', async () => {
  const { store } = database()
  let readyFlag = true
  const app = createApi(store, id, [origin], { limit: 100, registerLimit: 2, ready: () => readyFlag })
  const readyPath = '/v1/receipts/' + id + '/ready'
  const ok = await app.request(readyPath)
  expect(ok.status).toBe(200)
  expect(await ok.json()).toEqual({ ready: true })
  readyFlag = false
  expect((await app.request(readyPath)).status).toBe(503)
  readyFlag = true
  expect((await app.request('/v1/receipts/other/ready')).status).toBe(404)
  expect((await app.request(readyPath, { method: 'PUT' })).status).toBe(405)
  expect((await app.request(readyPath + '?x=1')).status).toBe(400)
  expect((await app.request(readyPath, { method: 'OPTIONS', headers: { origin } })).status).toBe(204)

  // Dedicated registration rate limit triggers independently of general GET limit.
  expect((await app.request(path, { method: 'PUT' })).status).toBe(202)
  expect((await app.request(path, { method: 'PUT' })).status).toBe(202)
  expect((await app.request(path, { method: 'PUT' })).status).toBe(429)
  expect((await app.request(readyPath)).status).toBe(200)
})
