import { Hono } from 'hono'
import type { HttpBindings } from '@hono/node-server'

export function createApp<State extends string>() {
  const app = new Hono<{ Bindings: HttpBindings, Variables: { state?: State } }>()
  app.onError((_error, c) => {
    c.header('Retry-After', '5')
    return c.json({ error:'unavailable' }, 503)
  })
  return app
}
