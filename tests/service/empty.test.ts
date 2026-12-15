import { expect, test } from 'vitest'
import { createApp } from '../../apps/receipt-service/src/app'

test('unknown routes fail in the in-process service fixture', async () => {
  const app = createApp()
  expect((await app.request('/unknown')).status).toBe(404)
})
