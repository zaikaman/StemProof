import { test, expect } from './offline'
import { pathToFileURL } from 'node:url'
import { restoreJournal } from './studio-fixture'
import { offlineStudio } from './recut-fixture'
import { reviewPage, outcome } from './review-fixture'

test('worker failure, retry, picker cancellation and reset during comparison', async ({ page }) => {
  await page.addInitScript(() => {
    let first = true
    window.Worker = class extends Worker {
      override postMessage(message: unknown, options?: Transferable[] | StructuredSerializeOptions) {
        if (!first)
          return super.postMessage(message, Array.isArray(options) ? { transfer: options } : options)
        first = false
        this.terminate()
        this.dispatchEvent(new ErrorEvent('error'))
      }
    }
  })
  await reviewPage(page)
  const wav = page.getByTestId('wav-a')
  await wav.setInputFiles('fixtures/masters/a.wav')
  await expect(page.getByRole('alert')).toContainText(/select your file again/i)
  await expect(page.getByTestId('pdf-a')).toHaveCount(0)
  await wav.setInputFiles('fixtures/masters/a.wav')
  await outcome(page, 'a', 'Pass')
  await wav.dispatchEvent('cancel')
  await outcome(page, 'a', 'Pass')
  await page.getByTestId('wav-b').setInputFiles('fixtures/masters/b.wav')
  await page.getByRole('button', { name: 'Reset' }).press('Enter')
  await expect(page.getByTestId('status-a')).toHaveCount(0)
  await expect(page.getByTestId('status-b')).toHaveCount(0)
})
test('unsupported signing leaves key locked', async ({ page }) => {
  await page.addInitScript(() => {
    SubtleCrypto.prototype.generateKey = async () => {
      throw new DOMException('Unsupported', 'NotSupportedError')
    }
  })
  await offlineStudio(page)
  await page.getByRole('button', { name: 'Contributor' }).click()
  const secret = crypto.randomUUID()
  await page.getByLabel('Passphrase', { exact: true }).fill(secret)
  await page.getByLabel('Confirm passphrase').fill(secret)
  await page.getByRole('button', { name: 'Create and download key' }).press('Enter')
  await expect(page.getByText(/does not support local Ed25519/)).toBeVisible()
  await expect(page.getByRole('button', { name: 'Use existing' })).toBeEnabled()
})
test('quota exhaustion preserves a retryable project', async ({ page }) => {
  await page.addInitScript(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'sources') {
        IDBObjectStore.prototype.put = put
        throw new DOMException('Limit', 'QuotaExceededError')
      }
      return put.apply(this, args)
    }
  })
  await page.goto(pathToFileURL('apps/studio/dist/index.html').href)
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await page.getByRole('button', { name: 'Check trust files' }).click()
  await page.getByRole('button', { name: 'New project' }).click()
  await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
  const drums = page.getByLabel('Drums WAV')
  await drums.setInputFiles('fixtures/audio/drums.wav')
  await expect(page.getByRole('alert')).toContainText(/free.*space/i)
  await drums.setInputFiles('fixtures/audio/drums.wav')
  await expect(page.getByRole('alert')).toHaveCount(0)
})
test('corrupt journal and borrowed receipt cannot authorize another payment', async ({ page }) => {
  await page.goto(pathToFileURL('apps/studio/dist/index.html').href)
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await page.getByRole('button', { name: 'Check trust files' }).click()
  await page
    .getByLabel('Import recovery journal')
    .setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{') })
  await expect(page.getByRole('alert').first()).toBeVisible()
  await expect(page.getByRole('button', { name: /Approve payment|Simulate|Resume signed/ })).toHaveCount(0)
  await page.reload()
  await restoreJournal(page)
  await page.getByLabel('Saved receipt JSON').setInputFiles('fixtures/receipts/b/proof.json')
  await expect(page.getByText(/Receipt verification failed/)).toBeVisible()
  await page.getByLabel('Saved receipt JSON').setInputFiles('fixtures/receipts/a/proof.json')
  await expect(page.getByRole('heading', { name: 'Ready offline' })).toBeVisible()
})
