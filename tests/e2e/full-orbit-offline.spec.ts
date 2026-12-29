import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'

const site = pathToFileURL('dist/product/studio/index.html').href

test('records fit beside each other and switch mid-play by keyboard with reduced motion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(site + '#listen')
  await page.getByRole('button', { name: 'Play Master A' }).waitFor()
  const transport = page.locator('.transport')
  const colors = () => transport.evaluate(el => [
    getComputedStyle(el).backgroundColor,
    getComputedStyle(el).color,
    getComputedStyle(el.querySelector('.timeline')!).color,
  ])
  const original = await colors()
  await page.getByRole('button', { name: 'Toggle color theme' }).click()
  await expect.poll(async () => (await colors()).every((value, i) => value !== original[i])).toBe(true)
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    const fits = await page.locator('.demo-records').evaluate((records) => {
      const discs = [...records.querySelectorAll('.demo-disc')].map((el) => el.getBoundingClientRect())
      const cues = [...records.querySelectorAll('.demo-cue')].map((el) => el.getBoundingClientRect())
      const player = document.querySelector('.transport')!.getBoundingClientRect()
      return discs.length === 2 && cues.length === 2 && discs.every((disc, i) =>
        disc.left >= player.left && disc.right <= player.right &&
        disc.bottom <= cues[i]!.top && cues[i]!.bottom <= player.top)
    })
    expect(fits, 'record and play label bounds at ' + width).toBe(true)
  }
  const position = page.getByRole('slider', { name: 'Playback position' })
  await position.fill('5')
  await page.getByRole('button', { name: 'Play Master A' }).press('Enter')
  await expect.poll(async () => Number(await position.inputValue())).toBeGreaterThan(5)
  await page.getByRole('button', { name: 'Play Master B' }).press('Space')
  await expect(page.getByRole('button', { name: 'Pause Master B' })).toBeVisible()
  expect(Number(await position.inputValue())).toBeGreaterThan(5)
  await expect(page.locator('.demo-track[data-playing=true] img')).toHaveCSS('animation-name', 'none')
})

test('offline replay isolates a one-sample edit from both historical settlements', async ({ page }) => {
  await page.goto(site)
  await page.getByRole('link', { name: 'Compare two masters' }).click()
  await expect(page.getByRole('heading', { name: 'Which mix can you send?' })).toBeVisible({ timeout: 15000 })
  await expect(page.getByText(/Historical Testnet replay/)).toBeVisible()
  await expect(page.getByText('One purchase, 3 payouts')).toBeVisible()
  await expect(page.getByText(/9 XLM.*Stellar testnet/)).toBeVisible()
  await page.getByRole('button', { name: 'View receipt for Master A' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('saved receipt')
  await expect(dialog).toContainText('accounts we control')
  await expect(dialog.getByText('Matched transfers')).toBeVisible()
  await expect(dialog.locator('tbody tr')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Check both licenses' }).click()
  await page.getByRole('button', { name: 'Try another campaign' }).click()
  await page.getByRole('button',{name:'Check a six-second cut'}).click()
  await expect(page.getByText(/shorter edition uses the original purchase/)).toBeVisible()
  await page.getByRole('button',{name:'Change the source recipient'}).click()
  await expect(page.getByText(/Keep the private licensed WAV/)).toBeVisible()
  await page.getByRole('button',{name:'Remove embedded evidence'}).click()
  await expect(page.getByText(/Recover the matching backup/)).toBeVisible()
  await page.getByRole('button',{name:'Restore original'}).click()
  for (const [id, name] of [['A', 'Northstar Spring'], ['B', 'Northstar Winter']] as const) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.getByRole('row', { name: /Campaign & rights/ })).toContainText('Wrong campaign')
    await page.getByRole('button', { name: 'Change one sample in Master ' + id }).click()
    await expect(page.getByRole('row', { name: id === 'A' ? /Audio\s+Fail\s+Audio changed\s+Pass/ : /Audio\s+Pass\s+Fail\s+Audio changed/ })).toBeVisible()
    await expect(page.getByRole('row', { name: 'Payments Pass Pass' })).toBeVisible()
    await expect(page.getByText('Neither file passed every check.')).toBeVisible()
    await page.getByRole('button', { name: 'Restore Master ' + id }).click()
    await expect(page.getByText('Master ' + id + ' matches the brief for ' + name + '.')).toBeVisible()
  }
})

test('judges can start without login and keep reviewing when collaboration is unavailable', async ({ page }) => {
  await page.goto(site + '#listen')
  await expect(page.getByRole('button', { name: 'Check both licenses' })).toBeVisible({ timeout: 15000 })
  await page.getByRole('link',{name:'Verify',exact:true}).first().click()
  await expect(page.getByTestId('wav-a')).toBeAttached()
})

test('standalone download checks a real purchase with no site or account', async ({ page }) => {
  await page.goto(pathToFileURL('dist/product/studio/downloads/verifier.html').href)
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  for (const [id, path] of Object.entries({
    policy: 'trust/policy.json', validators: 'trust/validators.toml',
    brief: 'briefs/a.json', 'wav-a': 'masters/a.wav',
  })) await page.getByTestId(id).setInputFiles('dist/product/studio/examples/' + path)
  await expect(page.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })
})
