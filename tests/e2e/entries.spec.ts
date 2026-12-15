import { test, expect } from './offline'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const name = 'studio'
test(name + ' starts from its own file and supports policy enrollment', async ({ page }) => {
  const errors: string[] = []
  page.on('requestfailed', request => errors.push(request.resourceType()))
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(pathToFileURL(resolve('apps', name, 'dist/index.html')).href)
  await expect(page).toHaveTitle('StemProof ' + name)
  await expect(page.getByRole('heading', { name: 'Licensing studio' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Open a testnet workspace' })).toBeVisible()
  await expect(page.getByRole('button', { name: /wallet/i })).toHaveCount(0)

  await page.getByRole('button', { name: 'Toggle color theme' }).click()
  await expect(page.locator('html')).toHaveClass(/dark/)
  await page.getByRole('button', { name: 'Toggle color theme' }).click()

  await page.getByRole('button', { name: 'Examples' }).click()
  await expect(page.getByText('Historical testnet purchases')).toBeVisible()
  await page.getByRole('button', { name: 'Contributor' }).click()
  await expect(page.getByLabel('Key role')).toBeVisible()
  await page.getByRole('button', { name: 'Workspace' }).click()
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await page.getByRole('button', { name: 'Check trust files' }).click()
  await expect(page.getByText('testnet-p30-20261215', { exact: true }).first()).toBeVisible()
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  expect(errors).toEqual([])

  await page.getByRole('button', { name: 'Change trust files' }).click()
  await page.getByRole('button', { name: 'Enroll a new testnet policy' }).click()
  const policy = JSON.parse(await readFile('fixtures/trust/policy.json', 'utf8'))
  for (let i = 0; i < 4; i++) {
    const s = policy.signers[i]
    await page.getByLabel(`Signer ${i + 1} label`).fill(s.displayLabel)
    await page.getByLabel(`Signer ${i + 1} public key`).fill(s.publicKey)
    if (s.payout) await page.getByLabel(`Signer ${i + 1} payout`).fill(s.payout)
  }
  await page.getByRole('button', { name: 'Validate & generate policy' }).click()
  await expect(page.getByText('Policy verified locally')).toBeVisible()
  await page.getByRole('button', { name: 'Open this workspace' }).click()
  await expect(page.getByRole('button', { name: 'New project' })).toBeVisible()
})
