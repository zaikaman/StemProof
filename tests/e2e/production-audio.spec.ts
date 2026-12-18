import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'
import { generateClippingWav, generateStereoWav, generateCanonicalMonoWav } from '../setup/audio-fixtures'

const studio = pathToFileURL('dist/product/studio/index.html').href
test('normalizes production recordings, preserves PCM and rejects excess duration', async ({ page }) => {
  test.setTimeout(60000)
  await page.goto(studio + '#publish')
  const input = page.getByLabel('Choose WAV')
  const upload = (bytes: Uint8Array) => input.setInputFiles({ name: 'take.wav', mimeType: 'audio/wav', buffer: Buffer.from(bytes) })
  await upload(generateStereoWav(45))
  await expect(page.getByText(/Converted to mono PCM16.*45.00 s/)).toBeVisible()
  const levels = page.getByLabel('Recording levels')
  await page.locator('summary').filter({ hasText: 'Audio analysis' }).click()
  await expect(levels).toBeVisible()
  await expect(levels).toContainText('RMS')
  await expect(levels).toContainText('dBFS')
  for (const ext of ['flac', 'aiff', 'mp3', 'ogg']) {
    await input.setInputFiles('tests/setup/audio/tone.' + ext)
    await expect(page.getByText(/Converted to mono PCM16.*0\.2\d s/)).toBeVisible()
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
    const length = page.getByLabel('Mix length (seconds)')
    await length.fill(String(seconds))
    await length.press('Enter')
    await expect(page.getByLabel('Seek mix')).toHaveAttribute('max', String(seconds * 48000))
    await page.getByRole('button', { name: 'Play mix' }).click()
    await expect(page.getByLabel('Master peak')).toContainText(/\d\.\d dBFS/)
    await page.getByRole('button', { name: 'Pause mix' }).click()
  }
})
