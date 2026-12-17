import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { initSync, review } from '../../generated/stemproof.js'
import { expect } from '@playwright/test'

export async function restoreJournal(page: import('@playwright/test').Page, url?: string) {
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
    await page.goto(url ?? pathToFileURL(resolve('apps/studio/dist/index.html')).href)
    if (url) {
      await page.getByRole('link', { name: 'Payment history and recovery' }).click()
      await page.getByText('Recover an order from files').click()
      await page.getByText('Use separate review files').click()
    }
    await page
      .getByLabel('Reviewed policy')
      .setInputFiles({ name: 'policy.json', mimeType: 'application/json', buffer: bytes })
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
  return { read, open, policy, ledger }
}

export async function paidStudio(page: import('@playwright/test').Page, url?: string) {
  await restoreJournal(page, url)
  await page.getByLabel('Saved receipt JSON').setInputFiles('fixtures/receipts/a/proof.json')
  await page.getByRole('button', { name: 'Continue to studio' }).click()
  for (const part of ['drums', 'bass', 'keys']) {
    await page.getByLabel('Attach ' + part).setInputFiles('fixtures/audio/' + part + '.wav')
    await expect(page.getByLabel('Attach ' + part)).toHaveCount(0)
  }
}
