import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'
import { generateClippingWav, generateStereoWav, generateCanonicalMonoWav } from '../setup/audio-fixtures'

const studio = pathToFileURL('dist/product/studio/index.html').href
test('normalizes production recordings, preserves PCM and rejects excess duration', async ({ page }) => {
  test.setTimeout(60000)
  await page.goto(studio + '#publish')
  const input = page.getByLabel('Choose recording')
  const replace = page.getByLabel('Replace file')
  const upload = (bytes: Uint8Array) => replace.setInputFiles({ name: 'take.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes) })
  await input.setInputFiles({ name: 'take.wav', mimeType: 'audio/wav', buffer: Buffer.from(generateStereoWav(45)) })
  await expect(page.getByText(/Converted to stereo PCM16.*45.00 s/)).toBeVisible({ timeout: 15000 })
  await expect(page.getByLabel('Listing preview')).toContainText('take')
  const levels = page.getByLabel('Recording levels')
  await expect(levels).toBeVisible()
  await expect(levels).toContainText('RMS')
  await expect(levels).toContainText('dBFS')
  for (const ext of ['flac', 'aiff', 'mp3', 'ogg']) {
    await replace.setInputFiles('tests/setup/audio/tone.' + ext)
    await expect(page.getByText(/Converted to stereo PCM16.*0\.2\d s/)).toBeVisible()
    await expect(levels).toContainText(/−2[01]\.\d dBFS/)
  }
  await upload(generateClippingWav())
  await expect(page.getByText(/Original PCM preserved/)).toBeVisible()
  await expect(page.getByText(/Clipping risk/)).toBeVisible()
  const full = generateCanonicalMonoWav(120)
  await upload(full)
  await expect(page.getByText(/Original PCM preserved.*120\.00 s/)).toBeVisible()
  const digest = await page.getByLabel('Preview recording').evaluate(async node => {
    const file = await (await fetch((node as HTMLAudioElement).src)).arrayBuffer()
    const hash = await crypto.subtle.digest('SHA-256', file)
    return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('')
  })
  expect(digest).toBe(createHash('sha256').update(full).digest('hex'))
  await upload(generateCanonicalMonoWav(120 + 1 / 48000))
  await expect(page.getByRole('alert').first()).toContainText('120 seconds')
})

test('renders and plays long arrangements with live master levels', async ({ page }) => {
  await page.goto(studio + '#studio')
  for (const seconds of [60, 120]) {
    await page.getByLabel('Add WAV files').setInputFiles({
      name: 'take.wav', mimeType:'audio/wav', buffer:Buffer.from(generateCanonicalMonoWav(seconds))
    })
    await page.getByRole('button', { name: 'Play mix' }).click()
    await expect.poll(async () => page.locator('.ar-strip meter').first().evaluate(m => (m as HTMLMeterElement).value)).toBeGreaterThan(0)
    await page.getByRole('button', { name: 'Pause preview' }).click()
    await page.getByRole('button', {name:'Remove',exact:true}).click()
  }
})
