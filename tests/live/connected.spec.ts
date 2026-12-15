import { test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { approvals } from './connected.ts'
test.use({ trace: 'off', screenshot: 'off', video: 'off' })
test('approved isolated project resumes and receives three new consents', async ({ browser }) => {
  test.skip(!process.env.STEMPROOF_CONNECTED_TRIAL, 'Requires approved private test profiles')
  test.setTimeout(300000)

  await approvals(browser, JSON.parse(readFileSync(process.env.STEMPROOF_CONNECTED_TRIAL!, 'utf8')))
})
