import { test, expect } from './offline'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

test('recovers from invalid, cancelled, unsupported and replaced inputs without a reload', async ({ page }) => {
  test.setTimeout(90_000)
  await page.goto(pathToFileURL('dist/verifier.html').href)
  await page.getByRole('link', { name: 'Open verifier' }).click()
  const wav = page.getByTestId('wav-a')
  const status = page.getByTestId('status-a')
  const set = (buffer: Buffer) => wav.setInputFiles({ name: 'track.wav', mimeType: 'audio/wav', buffer })
  await wav.setInputFiles([])
  await expect(status).toHaveCount(0)
  await set(Buffer.alloc(0))
  await expect(page.getByRole('alert')).toContainText('empty')
  await wav.evaluate(el => {
    const files = new DataTransfer()
    files.items.add(new File([new Uint8Array(40 * 1024 ** 2 + 1)], 'big.wav'))
    ;(el as HTMLInputElement).files = files.files
    el.dispatchEvent(new Event('change', { bubbles: true }))
  })
  await expect(page.getByRole('alert')).toContainText('40 MiB')
  const bytes = await readFile('fixtures/masters/a.wav')
  const offset = bytes.indexOf('STPF')
  expect(offset).toBeGreaterThan(0)
  const altered = Buffer.from(bytes)
  altered[offset] = 0
  await set(altered)
  await expect(status).toContainText('Fail', { timeout: 15_000 })
  await expect(page.getByTestId('backup-a')).toHaveCount(0)
  bytes.writeUInt16LE(9, offset + 4)
  await set(bytes)
  await expect(page.getByText(/Unsupported version/).first()).toBeVisible({ timeout: 15_000 })
  await wav.setInputFiles('fixtures/audio/mix.wav')
  await expect(page.getByText(/Evidence missing/).first()).toBeVisible({ timeout: 15_000 })
  await page.getByTestId('brief').setInputFiles('fixtures/briefs/a.json')
  await page.getByTestId('policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByTestId('validators').setInputFiles('fixtures/trust/validators.toml')
  await page.getByTestId('backup-a').setInputFiles({name:'a.stpf', mimeType:'application/octet-stream',
    buffer: (await readFile('fixtures/masters/a.wav')).subarray(offset,offset+bytes.readUInt32LE(offset-4))})
  await expect(status).toContainText('Pass', { timeout: 15_000 })
  await wav.dispatchEvent('cancel')
  await expect(status).toContainText('Pass')
  await page.getByTestId('wav-b').setInputFiles('fixtures/masters/b.wav')
  await expect(page.getByText('Identical audio')).toBeVisible({ timeout: 15_000 })
  await set(Buffer.alloc(0))
  await expect(page.getByText('Identical audio')).toHaveCount(0)
  await expect(page.getByTestId('pdf-a')).toHaveCount(0)
  await wav.setInputFiles('fixtures/masters/a.wav')
  await wav.setInputFiles('fixtures/masters/b.wav')
  await expect(status).toContainText('Fail', { timeout: 15_000 })
  await expect(page.getByTestId('review-a')).toContainText('CAMPAIGN_MISMATCH')
})

