import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import postgres from 'postgres'
import { DatabaseSync } from 'node:sqlite'
import { authenticate, receive as record } from '../../../sdk/receiver.mjs'
import { webhookConfig, dispatch } from '../src/webhooks.ts'
import { startDisposablePostgres } from './pg-harness.ts'

test('only committed events reach the configured receiver, signed and retryable', async t => {
  assert.equal(webhookConfig({}), undefined)
  const secret = randomBytes(32).toString('hex')
  const env = { STEMPROOF_WEBHOOK_SECRET: secret, STEMPROOF_WEBHOOK_URL: 'https://example.org/events' }
  assert.throws(() => webhookConfig({ ...env, STEMPROOF_WEBHOOK_URL: 'http://example.org' }))
  assert.throws(() => webhookConfig({ ...env, STEMPROOF_WEBHOOK_SECRET: '' }))
  const config = webhookConfig(env)
  const pg = await startDisposablePostgres()
  t.after(() => pg.stop())
  await pg.applySchemas()
  await pg.applySchemas()
  const sql = postgres(pg.databaseUrl, { connection: { 'stemproof.webhook': config.destination } })
  t.after(() => sql.end({ timeout: 1 }))
  const insert = (tx, id) => tx`insert into license_orders
    (order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
    values(${id},'payer','digest',${`hash-${id}`},42,'{}',90000000,'private') on conflict do nothing`
  await insert(pg.sql, 'disabled')
  await assert.rejects(sql.begin(async tx => {
    await insert(tx, 'rollback')
    throw Error('abort')
  }), /abort/)
  await insert(sql, 'paid')
  await insert(sql, 'paid')
  const [link] = await sql`insert into review_links(token_digest,producer_wallet,project_title,campaign_label,expires_at)
    values('private','private','private','private',now()+interval '1 day') returning id`
  const [version] = await sql`insert into review_versions(review_id,version_number,label,recipe_hex,preview_object_key,duration_seconds)
    values(${link.id},1,'private','private','private',60) returning id`
  await sql`insert into review_comments(review_id,version_id,author_name,timestamp_ms,body)
    values(${link.id},${version.id},'private',100,'private')`
  await sql`insert into review_decisions(review_id,version_id,status,author_name,note,decided_at)
    values(${link.id},${version.id},'approved','private','private',now())`
  const signal = new AbortController().signal
  const calls = []
  const inbox = new DatabaseSync(':memory:')
  t.after(() => inbox.close())
  const effects = []
  const receive = async (url, { body, headers, redirect }) => {
    const raw = Buffer.from(body)
    const h = new Headers(headers)
    const event = authenticate(raw, h, secret)
    if (record(inbox, raw, h, secret)) effects.push(event.id)
    calls.push({ event, url, redirect, body, h })
    return new Response(null, { status: event.type === 'payment.confirmed' && calls.length <= 3 ? 503 : 204 })
  }
  await dispatch(sql, { ...config, destination: 'other' }, signal, receive)
  assert.equal(calls.length, 0)
  await Promise.all([dispatch(sql, config, signal, receive), dispatch(sql, config, signal, receive)])
  assert.deepEqual(calls.map(x => x.event.type).sort(), ['payment.confirmed','review.commented','review.decided'])
  for (const { url, redirect, body, h } of calls) {
    assert.equal(url, config.url)
    assert.equal(redirect, 'error')
    assert(!body.includes('private'))
    assert.throws(() => authenticate(Buffer.from(body+' '), h, secret))
    h.set('stemproof-timestamp', '1000000000')
    assert.throws(() => authenticate(Buffer.from(body), h, secret))
  }
  const payment = calls.find(x => x.event.type === 'payment.confirmed').event
  assert.equal(payment.data.totalStroops, '90000000')
  await dispatch(sql, config, signal, receive)
  assert.equal(calls.length, 3)
  await sql`update webhook_outbox set due=now()`
  await dispatch(sql, config, signal, receive)
  assert.deepEqual(calls[3].event, payment)
  assert.equal(effects.filter(id => id === payment.id).length, 1)
  assert.equal(effects.length, 3)
  assert.equal((await sql`select * from webhook_outbox`).length, 0)
})
