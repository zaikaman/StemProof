import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { test, expect } from './offline'

const site = pathToFileURL('dist/product/studio/index.html').href
for (const width of [390, 1280]) {
  test('catalog playback and signed edit limits at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 })
    await page.goto(site + '#studio')
    await expect(page.getByRole('button', { name: 'Play mix' })).toBeEnabled()
    await page.getByRole('button', { name: 'Play mix' }).click()
    await expect(page.getByRole('button', { name: /Pause/ })).toBeVisible()
    const bass = page.getByRole('combobox', { name: 'Bass' })
    await bass.selectOption({ label: 'Locked Gain · Devon · 3 XLM' })
    await expect(page.getByText('Gain locked')).toBeVisible()
    const gain = page.getByLabel('Bass volume percent')
    await gain.press('ArrowLeft')
    await expect(page.getByRole('alert')).toContainText('Devon · Locked Gain does not allow gain')
    await expect(page.getByRole('button', { name: /Pay 3 musicians/ })).toBeDisabled()
    await gain.press('ArrowRight')
    await expect(page.getByRole('alert')).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}
test('publish preserves canonical PCM and converts stereo 44.1 kHz audio', async ({ page }) => {
  await page.goto(site + '#publish')
  const input = page.getByLabel('Choose WAV')
  await input.setInputFiles('fixtures/audio/drums.wav')
  await expect(page.getByText(/Original PCM preserved/)).toBeVisible()
  const buffer = readFileSync('fixtures/audio/mix.wav')
  buffer.writeUInt32LE(44100, 24)
  buffer.writeUInt32LE(44100 * 4, 28)
  await input.setInputFiles({ name: 'stereo.wav', mimeType: 'audio/wav', buffer })
  await expect(page.getByText(/Converted to mono PCM16/)).toBeVisible()
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue('stereo')
  await expect(page.getByRole('button', { name: /Sign standing grant/ })).toBeDisabled()
})
