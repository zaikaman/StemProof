import { createHmac } from 'node:crypto'
import { describe, expect, it } from 'vitest'
// @ts-expect-error untyped SDK module
import { authenticate } from '../../sdk/receiver.mjs'

const secret = 's'.repeat(32)
const body = Buffer.from(JSON.stringify({ schema: 'stemproof/event/1', id: 'e1' }))

function headers(overrides: { time?: string; signature?: string } = {}) {
  const time = overrides.time ?? String(Math.floor(Date.now() / 1000))
  const digest = createHmac('sha256', secret).update(time + '.').update(body).digest('hex')
  return new Headers({
    'stemproof-timestamp': time,
    'stemproof-signature': overrides.signature ?? 'v1=' + digest,
  })
}

describe('webhook receiver', () => {
  it('authenticates a fresh signed event', () => {
    expect(authenticate(body, headers(), secret)).toEqual({ schema: 'stemproof/event/1', id: 'e1' })
  })

  it('rejects missing secrets, bad timestamps and bad signature shapes', () => {
    expect(() => authenticate(body, headers(), '')).toThrow(/Invalid webhook/)
    expect(() => authenticate(body, headers(), 'short')).toThrow(/Invalid webhook/)
    expect(() => authenticate(body, headers({ time: '123' }), secret)).toThrow(/Invalid webhook/)
    expect(() => authenticate(body, headers({ time: '1000000000' }), secret)).toThrow(/Invalid webhook/)
    expect(() => authenticate(body, headers({ signature: 'v1=xyz' }), secret)).toThrow(/Invalid webhook/)
    expect(() => authenticate(body, headers({ signature: 'v2=' + 'a'.repeat(64) }), secret)).toThrow(/Invalid webhook/)
  })

  it('rejects a forged body and unsupported schemas', () => {
    expect(() => authenticate(Buffer.from('{"schema":"stemproof/event/1","id":"e2"}'), headers(), secret)).toThrow(/Invalid signature/)
    const other = Buffer.from(JSON.stringify({ schema: 'stemproof/event/2', id: 'e1' }))
    const time = String(Math.floor(Date.now() / 1000))
    const digest = createHmac('sha256', secret).update(time + '.').update(other).digest('hex')
    const signed = new Headers({ 'stemproof-timestamp': time, 'stemproof-signature': 'v1=' + digest })
    expect(() => authenticate(other, signed, secret)).toThrow(/Unsupported event/)
  })
})
