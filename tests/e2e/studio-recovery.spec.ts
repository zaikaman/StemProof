import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { initSync, review } from '../../generated/stemproof.js'
import { test, expect } from './offline'

test('restore a historical journal, reject borrowed proof and recheck the saved receipt against changed coverage', async ({ page }) => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  const read = (path: string) => readFileSync('fixtures/' + path)
  const policy = read('trust/policy.json')
  const { purchase, privateTerms } = JSON.parse(
    review(read('masters/a.wav'), undefined, read('briefs/a.json'), policy, read('trust/validators.toml')),
  ).manifest
  const { hash, ledger, envelopeXdr, resultXdr, resultMetaXdr, fee } = JSON.parse(
    read('receipts/a/capture.json').toString(),
  )
  const file = (value: unknown) => ({
    name: 'private.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(value)),
  })
  async function open(bytes: Buffer) {
    await page.goto(pathToFileURL(resolve('apps/studio/dist/index.html')).href)
    await page.getByLabel('Reviewed policy').setInputFiles({ name: 'policy.json', mimeType: 'application/json', buffer: bytes })
    await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
    await page.getByRole('button', { name: 'Check trust files' }).click()
  }
  await open(policy)
  await page.getByLabel('Import recovery journal').setInputFiles(
    file({
      schema: 'stemproof/recovery/1',
      profile: JSON.parse(policy.toString()).epoch,
      purchase,
      privateTerms,
      attempts: [
        {
          txHash: hash,
          sequence: '26841118943477763',
          minTime: '0',
          maxTime: '1797271853',
          stage: 'confirmed',
          ledger,
          envelopeXdr,
          resultXdr,
          resultMetaXdr,
          feeStroops: fee,
        },
      ],
    }),
  )
  await expect(page.getByText('Reconciling payment', { exact: true })).toBeVisible()
  await page.getByText('Recover evidence from a file').click()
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
