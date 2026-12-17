import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'
import { fixture, jsonFile, offlineStudio, selectFiles } from './recut-fixture'

test('cold review of each independent edition without a key or previous edition', async ({ page }) => {
  const check = await offlineStudio(page)
  await selectFiles(page)
  await page.getByRole('button', { name: 'Verify original' }).click()
  await page.getByText('Advanced timing and levels').click()
  const start = page.getByLabel('Start frame', { exact: true })
  await expect(start).toHaveValue('0')
  await start.fill('432001')
  await expect(page.getByRole('alert')).toContainText('leaves six seconds')
  await expect(page.getByLabel('Encrypted editor key')).toHaveCount(0)
  await start.fill('432000')
  await expect(page.getByText('0:09.000 – 0:15.000')).toBeVisible()
  await page.getByRole('button', { name: 'Play recut' }).click()
  await page.getByRole('button', { name: 'Pause recut' }).click()
  await page.getByRole('button', { name: 'Change files' }).click()
  await page.getByLabel('Production WAV').setInputFiles('fixtures/masters/stripped.wav')
  await expect(start).toHaveCount(0)
  await page.getByLabel('Evidence backup').setInputFiles('fixtures/masters/a.stpf')
  await page.getByRole('button', { name: 'Verify original' }).click()
  await expect(start).toHaveValue('0')
  check()
})

for (const name of ['recut', 'a']) {
  test('independent verifier opens ' + name + ' in isolation', async ({ page }) => {
    await page.goto(pathToFileURL('dist/verifier.html').href + '#verify')
    for (const [id, path] of [
      ['policy', 'trust/policy.json'], ['validators', 'trust/validators.toml'],
      ['brief', 'briefs/a.json'], ['wav-a', 'masters/' + name + '.wav'],
    ] as const) await page.getByTestId(id).setInputFiles('fixtures/' + path)
    await expect(page.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })
  })
}
