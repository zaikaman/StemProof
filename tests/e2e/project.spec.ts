import { test, expect } from './offline'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

test('a project resumes with validated recordings and the same private request', async ({ page }) => {
  const { purchase } = JSON.parse(await readFile('fixtures/receipts/a/order.json', 'utf8'))
  async function enter() {
    await page.goto(pathToFileURL(resolve('apps/studio/dist/index.html')).href)
    await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
    await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
    await page.getByRole('button', { name: 'Check trust files' }).click()
    await page.getByRole('button', { name: 'New project' }).click()
  }
  async function request() {
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Download drums request' }).click()
    return JSON.parse(await readFile(await (await download).path(), 'utf8'))
  }

  await enter()
  await page.getByLabel('Payment wallet address').fill(purchase.payer)
  await page.getByLabel('Who can edit').selectOption({ index: 1 })
  await page.getByLabel('Use from').fill('2026-12-15T22:20')
  await page.getByLabel('Use until').fill('2027-01-01T00:00')
  await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
  for (const [slot, part] of ['drums', 'bass', 'keys'].entries()) {
    await page.getByLabel(part + ' WAV').setInputFiles('fixtures/audio/' + part + '.wav')
    await page.getByLabel(part + ' recording').click()
    await expect(page.getByText(purchase.items[slot].source)).toBeVisible()
    await page.getByRole('button', { name: 'Close' }).click()
  }
  await page.getByLabel('Drums WAV').setInputFiles('fixtures/audio/mix.wav')
  await expect(page.getByRole('alert')).toContainText('mono PCM16')
  await expect(page.getByLabel('Drums out', { exact: true })).toBeHidden()
  await page.getByLabel('Drums trim end (seconds)').fill('14.25')
  await page.getByLabel('Drums trim end (seconds)').blur()
  await page.getByText('Advanced timing and levels').click()
  await expect(page.getByLabel('Drums out', { exact: true })).toHaveValue('684000')
  await page.getByLabel('Drums out', { exact: true }).fill('700000')
  await page.getByLabel('Drums out', { exact: true }).blur()
  await page.getByRole('button', { name: 'Save arrangement' }).click()
  await expect(page.getByText('Arrangement saved')).toBeVisible()
  await page.reload()
  await enter()
  await page.getByText('Resume a saved project').click()
  await page.locator('.drafts-list button').first().click()
  await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
  await expect(page.getByLabel('Drums out', { exact: true })).toHaveValue('700000')
  await expect(page.getByRole('button', { name: 'Review and sign' })).toHaveCount(0)
  await page.getByLabel('Lock the original').check()
  const prepare = page.getByRole('button', { name: 'Save and prepare requests' })
  await expect(prepare).toBeDisabled()
  await page.getByRole('button', { name: /2\. Team & roster/ }).click()
  for (const part of ['drums', 'bass', 'keys']) {
    await page.getByLabel('Reviewed ' + part + ' musician').selectOption('open')
  }
  await page.getByRole('button', { name: /3\. Recordings & mix/ }).click()
  await expect(prepare).toBeEnabled()
  await page.getByRole('button', { name: 'Save and prepare requests' }).click()
  const first = await request()
  expect(first).toMatchObject({
    schema: 'stemproof/request/1',
    payer: purchase.payer,
    slot: 0,
    source: purchase.items[0].source,
    terms: { validUntil: '1798761600', useCode: 1 },
  })
  expect(first.terms.initialRecipe).toMatch(/^0100[0-9a-f]{110}$/)
  expect(first.terms).not.toHaveProperty('salt')

  await page.reload()
  await enter()
  await page.getByText('Resume a saved project').click()
  await page.getByRole('button', { name: new RegExp(first.orderId.slice(-12)) }).click()
  expect(await request()).toEqual(first)
  await page.getByRole('button', { name: 'Start a revision', exact: false }).click()
  await page.getByRole('button', { name: 'Save and prepare requests' }).click()
  expect((await request()).orderId).not.toBe(first.orderId)
})
