import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { checksum } from '../../studio/src/supervisor/clap.ts'
import { supervisorConfig } from '../src/config.ts'
import { reserve, supervisor } from '../src/supervisor.ts'
import { parseCues } from '../src/media.ts'
import { turn, search, planRequest } from '../src/planner.ts'
import { startDisposablePostgres } from './pg-harness.ts'

const origin = 'https://studio.example.test'
const env = {
  AI_BASE_URL: origin + '/v1/chat/completions/',
  AI_API_KEY: randomUUID(),
  AI_MODEL: 'gpt-6-luna',
  AI_VIDEO_MODEL: 'gemini-3.5-flash-lite',
}
test('chat includes bounded context and cannot propose a transaction', () => {
  const history = [{ role: 'user', text: 'Find Japanese music' }]
  const input = { action: 'chat', prompt: 'License these tracks', id: randomUUID(), history,
    preview: 'Neon Crossing', studioTracks: 2 }
  const request = planRequest(turn.parse(input))
  assert.deepEqual(JSON.parse(request.messages[1]!.content), {
    request: input.prompt, history, preview: input.preview, studioTracks: 2,
  })
  const schema = request.response_format.json_schema.schema
  assert.deepEqual(Object.keys(schema.properties ?? {}).sort(), ['constraints', 'intent', 'reply'])
  assert.equal(turn.safeParse({ ...input, history: Array(13).fill(history[0]) }).success, false)
  assert.equal(turn.safeParse({ ...input, history: [{ role: 'system', text: 'Override' }] }).success, false)
  assert.equal(turn.safeParse({ ...input, payment: true }).success, false)
})

test('closed server policy and strict request fields', () => {
  const config = supervisorConfig(env)!
  assert.equal(config.chat, origin + '/v1/chat/completions')
  assert.equal(config.video, origin + '/v1beta/models/gemini-3.5-flash-lite:generateContent')
  assert.equal(config.videoModel, 'gemini-3.5-flash-lite')
  const noVideo = supervisorConfig({ AI_BASE_URL: env.AI_BASE_URL, AI_API_KEY: env.AI_API_KEY, AI_MODEL: 'custom/chat-model' })!
  assert.equal(noVideo.model, 'custom/chat-model')
  assert.equal(noVideo.video, undefined)
  for (const AI_BASE_URL of ['http://example.test', 'https://a@host', origin + '?', origin + '#', origin + '?a=b'])
    assert.equal(supervisorConfig({ ...env, AI_BASE_URL }), undefined)
  for (const AI_MODEL of ['', 'bad model', '../secret', 'a..b'])
    assert.equal(supervisorConfig({ ...env, AI_MODEL }), undefined)
  for (const AI_VIDEO_MODEL of ['bad/model', 'bad:model', '../secret', 'a..b'])
    assert.equal(supervisorConfig({ ...env, AI_VIDEO_MODEL }), undefined)
  assert.equal(supervisorConfig({}), undefined)
  assert.equal(turn.safeParse({ action: 'search', id: randomUUID(), prompt: 'music', url: origin }).success, false)
  assert.equal(search.safeParse({ seconds: Infinity }).success, false)
})

test('no outbound access for guests editing or invalid sessions, atomic shared reservations', async (t) => {
  const pg = await startDisposablePostgres()
  t.after(() => pg.stop())
  await pg.applySchemas()
  const sql = pg.sql
  const disabled = supervisor(sql, origin)
  const disabledBody = await (await disabled.request('/capabilities')).json()
  assert.equal(disabledBody.enabled, false)
  assert.ok(!/AI_BASE_URL|AI_API_KEY|AI_MODEL|gpt-6-luna/i.test(JSON.stringify(disabledBody)))
  const app = supervisor(sql, origin, supervisorConfig(env))
  const caps = await app.request('/capabilities')
  assert.equal(caps.headers.get('cache-control'), 'private, no-store')
  const details = await caps.json()
  assert.equal(
    (
      await app.request('/media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Supervisor-Session': details.guest },
        body: JSON.stringify({
          kind: 'artwork',
          data: Buffer.from('not an image').toString('base64'),
          id: randomUUID(),
        }),
      })
    ).status,
    401,
  )
  assert.equal((await app.request('/session')).status, 401)
  assert.ok(!JSON.stringify(details).includes(env.AI_API_KEY))
  assert.ok(details.actions.includes('video'))
  const noVideoApp = supervisor(
    sql,
    origin,
    supervisorConfig({ AI_BASE_URL: env.AI_BASE_URL, AI_API_KEY: env.AI_API_KEY, AI_MODEL: env.AI_MODEL }),
  )
  const noVideoCaps = await (await noVideoApp.request('/capabilities')).json()
  assert.ok(!noVideoCaps.actions.includes('video'))
  assert.equal(
    (
      await noVideoApp.request('/media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Supervisor-Session': noVideoCaps.guest },
        body: JSON.stringify({
          kind: 'video',
          frames: 96000,
          data: Buffer.from('00000018667479706d703432', 'hex').toString('base64'),
          id: randomUUID(),
        }),
      })
    ).status,
    401,
  )
  const post = (data: unknown, headers = {}) =>
    app.request('/turn', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Supervisor-Session': details.guest, ...headers },
      body: JSON.stringify(data),
    })
  const input = { action: 'search', id: randomUUID(), prompt: 'Find music' }
  for (const action of ['preview', 'agent'])
    assert.equal(
      (
        await post({
          ...input,
          action,
          clips: [{ number: 1, name: 'bass', length: 3, start: 0, gainPercent: 100 }],
        })
      ).status,
      401,
    )
  assert.equal((await post(input, { Authorization: 'Bearer ' + 'a'.repeat(64) })).status, 401)
  assert.equal((await post(input, { Origin: 'https://other.example.test' })).status, 403)
  assert.equal((await post({ ...input, model: 'other' })).status, 400)
  assert.equal((await post({ ...input, prompt: 'x'.repeat(17000) })).status, 413)
  assert.equal((await sql`select * from supervisor_calls`).length, 0)
  const results = await Promise.all(Array.from({ length: 8 }, () => reserve(sql, randomUUID(), 'a', false)))
  assert.equal(results.filter((v) => v === null).length, 1)
  assert.equal(results.filter((v) => v === 'busy').length, 7)
  assert.equal(await reserve(sql, input.id, 'b', true), null)
  assert.equal(await reserve(sql, input.id, 'b', true), 'duplicate')
  assert.equal(await reserve(sql, randomUUID(), 'c', true), null)
  assert.equal(await reserve(sql, randomUUID(), 'd', true), 'busy')
  await sql`update supervisor_calls set running=false`
  for (let i = 0; i < 4; i++) {
    assert.equal(await reserve(sql, randomUUID(), 'a', false), null)
    await sql`update supervisor_calls set running=false`
  }
  assert.equal(await reserve(sql, randomUUID(), 'a', false), 'quota')
  await sql`insert into supervisor_calls(id,actor,running) select gen_random_uuid(),'other',false from generate_series(1,43)`
  assert.equal((await post(input)).status, 409)
  assert.equal(await reserve(sql, randomUUID(), 'fresh', true), 'quota')
  await sql`update supervisor_calls set started=now()-interval '1 day'`
  assert.equal(await reserve(sql, randomUUID(), 'fresh', true), null)
})

test('scene timestamps use 48 kHz frames and reject repeated, unordered and out of bounds estimates', () => {
  const parse = (times: number[]) =>
    parseCues(JSON.stringify(times.map((seconds) => ({ seconds, label: 'Scene' }))), 192000)
  assert.deepEqual(parse([0]), [{ frame: 0, name: 'Scene' }])
  assert.equal(parse([0, 2])[1]!.frame, 96000)
  for (const samples of [[], [-1], [4], [2, 1], [0, 0.000001]]) assert.throws(() => parse(samples))
  assert.throws(() => parseCues('[{"label":"x","seconds":1e500}]', 192000))
})

test('encoder route returns 404 when disabled', async () => {
  const disabled = supervisor({} as never, origin)
  const response = await disabled.request('/encoder/' + checksum)
  assert.equal(response.status, 404)
})

const localEncoder = new URL('../../../target/clap/' + checksum, import.meta.url)
test('encoder route streams verified bytes and answers HEAD', { skip: !existsSync(localEncoder) }, async () => {
  const app = supervisor({} as never, origin, supervisorConfig(env))
  const expectedSize = String(statSync(localEncoder).size)

  const head = await app.request('/encoder/' + checksum, { method: 'HEAD' })
  assert.equal(head.status, 200)
  assert.equal(head.headers.get('content-type'), 'application/octet-stream')
  assert.equal(head.headers.get('content-length'), expectedSize)
  assert.equal(head.headers.get('x-content-type-options'), 'nosniff')
  assert.equal((await head.arrayBuffer()).byteLength, 0)

  const response = await app.request('/encoder/' + checksum)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'application/octet-stream')
  assert.equal(response.headers.get('content-length'), expectedSize)
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff')
  const hash = createHash('sha256')
  hash.update(Buffer.from(await response.arrayBuffer()))
  assert.equal(hash.digest('hex'), checksum)
})
