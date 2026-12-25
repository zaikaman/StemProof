import { createHmac, hash } from 'node:crypto'
import type postgres from 'postgres'

export function webhookConfig(env: NodeJS.ProcessEnv = process.env) {
  const raw = env.STEMPROOF_WEBHOOK_URL
  const secret = env.STEMPROOF_WEBHOOK_SECRET
  if (!raw && !secret) return
  const url = URL.parse(raw ?? '')
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.hash || url.search ||
      !secret || secret.length < 32 || /\s/.test(secret))
    throw Error('Set an HTTPS webhook URL and a secret of at least 32 non-whitespace characters')
  return { url: url.href, destination: hash('sha256', url.href), secret }
}

type Config = NonNullable<ReturnType<typeof webhookConfig>>

// A short lease lets another worker recover abandoned deliveries. Never hold
// the database transaction open across an external request.
export async function dispatch(
  sql: postgres.Sql,
  config: Config,
  signal: AbortSignal,
  send = fetch,
  verifyIdentity?: () => Promise<unknown>,
) {
  if (verifyIdentity) await verifyIdentity()
  const rows = await sql`with pending as (
    select id from webhook_outbox where destination=${config.destination}
    and due <= now() and attempts < 8 order by due limit 8 for update skip locked
  ) update webhook_outbox o set attempts=attempts+1, due=now()+interval '60 seconds'
    from pending p where o.id=p.id returning o.id,o.event,o.attempts`
  await Promise.all(rows.map(async ({ id, event, attempts }) => {
    const body = JSON.stringify(event)
    const timestamp = String(Math.floor(Date.now() / 1000))
    const signature = createHmac('sha256', config.secret).update(timestamp + '.').update(body).digest('hex')
    let delivered = false
    try {
      const response = await send(config.url, {
        method: 'POST', body, redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        headers: {
          'content-type': 'application/json',
          'stemproof-timestamp': timestamp,
          'stemproof-signature': 'v1=' + signature,
        },
      })
      delivered = response.ok
      await response.body?.cancel()
    } catch { /* Transport failures leave the event eligible for retry. */ }
    if (delivered) await sql`delete from webhook_outbox where id=${id}`
    else {
      await sql`update webhook_outbox set due=now()+${15 * 2 ** (attempts - 1)} * interval '1 second'
        where id=${id} and attempts=${attempts}`
      if (attempts === 8) console.error('Webhook delivery exhausted', id)
    }
  }))
}

export function startWebhooks(
  sql: postgres.Sql,
  config: Config,
  signal: AbortSignal,
  verifyIdentity?: () => Promise<unknown>,
) {
  async function tick() {
    try { await dispatch(sql, config, signal, fetch, verifyIdentity) }
    catch { console.error('Webhook queue unavailable') }
    if (!signal.aborted) setTimeout(tick, 3000).unref()
  }
  void tick()
}
