import { readFileSync } from 'node:fs'
import { restoreJournal } from './studio-fixture'
import { test, expect } from './offline'

test('restore a historical journal, reject borrowed proof and recheck the saved receipt against changed coverage', async ({ page }) => {
  const { read, open, policy, ledger } = await restoreJournal(page)
  await page.getByLabel('Saved receipt JSON').setInputFiles('fixtures/receipts/b/proof.json')
  await expect(page.getByText(/Receipt verification failed/)).toBeVisible()
  await page.getByLabel('Saved receipt JSON').setInputFiles('fixtures/receipts/a/proof.json')
  await expect(page.getByRole('heading', { name: 'Ready offline' })).toBeVisible()
  await expect(page.getByText('Network fee charged', { exact: false })).toHaveCount(0)
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download private receipt' }).click()
  expect(readFileSync(await (await download).path()).equals(read('receipts/a/proof.json'))).toBe(true)
  await open(Buffer.from(JSON.stringify({ ...JSON.parse(policy.toString()), lastLedger: ledger - 1 })))
  await page.getByRole('button', { name: 'Open evidence' }).click()
  await expect(page.getByText(/Saved evidence failed verification/)).toBeVisible()
  await expect(page.getByRole('button', { name: /Approve payment|Simulate|Resume signed/ })).toHaveCount(0)
})
