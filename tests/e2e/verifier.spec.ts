import { test, expect } from './offline'
import { copyFile, readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

test('standalone copy compares both purchases and rechecks both after each trust change', async ({ page, context }, testInfo) => {
  test.setTimeout(90_000)
  const copy = testInfo.outputPath('private review.html')
  await copyFile('dist/verifier.html', copy)
  const url = pathToFileURL(copy).href
  const attempts: string[] = []
  page.on('pageerror', error => attempts.push(error.message))
  // Only this copy is available. Deny even reads from the local build tree.
  await context.route(/^(?:file|chrome-extension):/, route => {
    if (route.request().url() === url) return route.continue()
    attempts.push(route.request().url())
    return route.abort()
  })
  await page.goto(url)
  await page.getByRole('link', { name: 'Open verifier' }).click()
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  await expect(page.getByText('Offline', { exact: true })).toBeVisible()
  const select = (id: string, path: string) => page.getByTestId(id).setInputFiles('fixtures/' + path)
  const outcomes = async (a: string, b: string) => {
    await expect(page.getByTestId('status-a')).toContainText(a, { timeout: 20_000 })
    await expect(page.getByTestId('status-b')).toContainText(b, { timeout: 20_000 })
  }
  await select('policy', 'trust/policy.json')
  await select('validators', 'trust/validators.toml')
  await select('brief', 'briefs/a.json')
  await select('wav-a', 'masters/a.wav')
  await select('wav-b', 'masters/b.wav')
  await outcomes('Pass', 'Fail')
  await expect(page.getByText('Identical audio')).toBeVisible()
  await select('brief', 'briefs/b.json')
  await outcomes('Fail', 'Pass')
  await page.getByTestId('remove-policy').click()
  await outcomes('Fail', 'Unknown')
  const policy = JSON.parse(await readFile('fixtures/trust/policy.json', 'utf8'))
  const signer = policy.signers[0].publicKey
  await page.getByTestId('review-b').getByRole('button', { name: 'Drums key' }).click()
  await expect(page.getByRole('dialog')).toContainText(signer)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByRole('button', { name: 'Reset' }).click()
  await expect(page.getByTestId('status-b')).toHaveCount(0)
  expect(attempts).toEqual([])
})

test('mobile listening keeps the playhead when inspecting splits or switching stems', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(pathToFileURL('dist/verifier.html').href)
  await page.getByRole('link', { name: 'Open verifier' }).click()
  await page.getByTestId('wav-a').setInputFiles('fixtures/masters/a.wav')
  await expect(page.getByTestId('status-a')).toContainText('Unknown', { timeout: 20_000 })
  const seek = page.getByRole('slider', { name: 'Playback position' })
  await seek.fill('5')
  await page.getByRole('button', { name: 'Solo Drums' }).click()
  await expect.poll(async () => Number(await seek.inputValue())).toBeGreaterThan(5)
  await page.getByRole('button', { name: 'License & splits' }).click()
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(page.locator('main')).toContainText('Unverified payment claims')
  await page.getByRole('button', { name: 'Listen' }).click()
  await page.getByRole('button', { name: 'Drums Unsolo' }).click()
  await expect(page.locator('.now')).toContainText('Full mix')
  await page.getByRole('button', { name: 'Pause' }).click()
  expect(Number(await seek.inputValue())).toBeGreaterThan(5)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})
