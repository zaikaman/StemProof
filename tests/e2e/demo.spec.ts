import { test, expect } from './offline'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'

test('explicit saved examples, independent downloads, no write to personal projects', async ({ page }) => {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'indexedDB', {
      get() {
        throw Error('Unexpected database access')
      },
    }),
  )
  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#examples')
  await expect(page.getByText('Historical testnet purchases')).toBeVisible()
  await page.getByRole('button', { name: 'Load recordings' }).click()
  await expect(page.locator('audio')).toHaveCount(3)
  await page.getByRole('button', { name: 'Play drums' }).click()
  const drums = page.locator('audio').first()
  await expect.poll(() => drums.evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Pause drums' }).click()
  const seek = page.getByRole('slider', { name: 'Seek drums' })
  await seek.press('End')
  await expect(drums).toHaveJSProperty('currentTime', await drums.evaluate((audio: HTMLAudioElement) => audio.duration))
  await seek.press('Home')
  await expect(drums).toHaveJSProperty('currentTime', 0)
  await page.getByRole('button', { name: 'More audio controls for drums' }).click()
  await expect(drums).toHaveJSProperty('controls', true)
  await page.getByRole('button', { name: 'Show waveform' }).click()
  await expect(drums).toHaveJSProperty('controls', false)
  for (const [label, path] of [
    ['Master A', 'masters/a.wav'],
    ['Master B', 'masters/b.wav'],
    ['Brief B', 'briefs/b.json'],
    ['Brief A', 'briefs/a.json'],
  ] as const) {
    const saved = page.waitForEvent('download', { timeout: 8000 })
    await page.getByRole('button', { name: label, exact: true }).click()
    expect(readFileSync(await (await saved).path()).equals(readFileSync('fixtures/' + path))).toBe(true)
  }
  await expect(page.getByRole('link', { name: 'Offline verifier' })).toHaveAttribute(
    'download',
    'verifier.html',
  )
  await expect(page.getByRole('button', { name: /Approve payment/ })).toHaveCount(0)
  await page.getByRole('button', {name:'Try a new testnet purchase'}).click()
  await expect(page.getByRole('link', {name:'Set up contributor keys'})).toHaveAttribute('href','#contributor')
  await expect(page.getByRole('link', {name:'Review team bindings'})).toHaveAttribute('href','#reviewer')
  await page.goto(pathToFileURL('dist/product/studio/studio/index.html').href + '#examples')
  await page.getByRole('button', { name: 'Load recordings' }).click()
  await expect(page.locator('audio')).toHaveCount(3)
})

test('review files and offline downloads match the cleared kit', async ({ page }) => {
  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#verify')
  await page.getByRole('link', { name: 'Offline example files' }).click()
  for (const [label, path] of [
    ['Sample policy', 'trust/policy.json'], ['Sample validators', 'trust/validators.toml'],
    ['Six-second recut', 'masters/recut.wav'], ['Listening WAV', 'masters/stripped.wav'],
    ['Backup', 'masters/a.stpf'], ['Proof A', 'receipts/a/proof.json'], ['Proof B', 'receipts/b/proof.json'],
  ] as const) {
    const [file] = await Promise.all([page.waitForEvent('download'),
      page.getByRole('button', { name: label, exact: true }).click()])
    expect(readFileSync(await file.path()).equals(readFileSync('fixtures/' + path))).toBe(true)
  }
  // Reload resets Chromium's 10-download-per-navigation limiter before the 4 offline kit downloads.
  await page.reload()
  for (const name of ['verifier.html', 'studio-offline.html', 'SHA256SUMS', 'EXAMPLE-SHA256SUMS']) {
    const [file] = await Promise.all([page.waitForEvent('download'),
      page.locator('a[download="' + name + '"]').click()])
    expect(readFileSync(await file.path()).equals(readFileSync('dist/product/studio/downloads/' + name))).toBe(true)
  }
})
