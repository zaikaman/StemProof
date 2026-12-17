import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'

const site = pathToFileURL('dist/product/studio/index.html').href

test('offline replay isolates a one-sample edit from both historical settlements', async ({ page }) => {
  await page.goto(site)
  await page.getByRole('link', { name: 'Try 60s offline demo' }).click()
  await expect(page.getByText(/Historical Stellar testnet replay/)).toBeVisible()
  await page.getByRole('button', { name: 'Inspect payments · Master A' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByText('Matched transfers')).toBeVisible()
  await expect(dialog.locator('tbody tr')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Check both licenses' }).click()
  await page.getByRole('button', { name: 'Try another campaign' }).click()
  await page.getByRole('button',{name:'Check a six-second cut'}).click()
  await expect(page.getByText(/shorter edition uses the original purchase/)).toBeVisible()
  await page.getByRole('button',{name:'Change the source recipient'}).click()
  await expect(page.getByText(/Keep the private WAV/)).toBeVisible()
  await page.getByRole('button',{name:'Remove embedded evidence'}).click()
  await expect(page.getByText(/Recover the matching backup/)).toBeVisible()
  await page.getByRole('button',{name:'Restore original'}).click()
  for (const id of ['A', 'B']) {
    await page.getByRole('button', { name: 'Campaign ' + id, exact: true }).click()
    await page.getByRole('button', { name: 'Change one sample in Master ' + id }).click()
    await expect(page.getByRole('row', { name: id === 'A' ? 'Audio Fail Pass' : 'Audio Pass Fail' })).toBeVisible()
    await expect(page.getByRole('row', { name: 'Payments Pass Pass' })).toBeVisible()
    await expect(page.getByText('Neither file passed every check.')).toBeVisible()
    await page.getByRole('button', { name: 'Restore Master ' + id }).click()
    await expect(page.getByText('Master ' + id + ' matches the brief for Campaign ' + id + '.')).toBeVisible()
  }
})

test('judges can start without login and keep reviewing when collaboration is unavailable', async ({ page }) => {
  await page.goto(site + '#listen')
  await expect(page.getByRole('button', { name: 'Check both licenses' })).toBeVisible()
  await page.getByRole('link',{name:'Verify',exact:true}).first().click()
  await expect(page.getByTestId('wav-a')).toBeAttached()
})

test('standalone download checks a real purchase with no site or account', async ({ page }) => {
  await page.goto(pathToFileURL('dist/product/studio/downloads/verifier.html').href + '#verify')
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  for (const [id, path] of Object.entries({
    policy: 'trust/policy.json', validators: 'trust/validators.toml',
    brief: 'briefs/a.json', 'wav-a': 'masters/a.wav',
  })) await page.getByTestId(id).setInputFiles('dist/product/studio/examples/' + path)
  await expect(page.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })
})
