import { expect, test } from 'vitest'
import { app } from '../../apps/receipt-service/src/app'

test('unknown routes fail in the in-process service fixture', async () => {
  expect((await app.request('/unknown')).status).toBe(404)
})
