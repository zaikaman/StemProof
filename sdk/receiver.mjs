import { createHmac, timingSafeEqual } from 'node:crypto'

// Pass the original request bytes before JSON parsing, with Fetch Headers.
export function authenticate(body, headers, secret) {
  const time = headers.get('stemproof-timestamp')
  const signature = headers.get('stemproof-signature')
  if (!secret || secret.length < 32 || !/^\d{10}$/.test(time) ||
      Math.abs(Math.floor(Date.now() / 1000) - Number(time)) > 300 ||
      !/^v1=[a-f0-9]{64}$/.test(signature)) throw Error('Invalid webhook')
  const digest = createHmac('sha256', secret).update(time + '.').update(body).digest()
  if (!timingSafeEqual(digest, Buffer.from(signature.slice(3), 'hex'))) throw Error('Invalid signature')
  const event = JSON.parse(new TextDecoder().decode(body))
  if (event.schema !== 'stemproof/event/1') throw Error('Unsupported event')
  return event // Persist once by event.id before returning 2xx.
}

// The inbox and the local effect share one database transaction. Keep network
// calls outside it. A worker can deliver committed rows using idempotency keys.
export function receive(db, body, headers, secret) {
  const event = authenticate(body, headers, secret)
  if (typeof event.id !== 'string' || !event.id) throw Error('Missing event ID')
  db.exec('CREATE TABLE IF NOT EXISTS inbox (id TEXT PRIMARY KEY, body BLOB NOT NULL)')
  return db.prepare('INSERT INTO inbox VALUES (?, ?) ON CONFLICT(id) DO NOTHING')
    .run(event.id, body).changes === 1
}
