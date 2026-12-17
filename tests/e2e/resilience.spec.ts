import { test, expect } from './offline'
import { pathToFileURL } from 'node:url'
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
