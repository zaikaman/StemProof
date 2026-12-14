import { serve } from '@hono/node-server'
import { app } from './app.ts'

serve({ fetch: app.fetch, hostname: '127.0.0.1', port: Number(process.env.PORT ?? 8787) },
  ({ port }) => console.log(`Listening on http://127.0.0.1:${port}`))
