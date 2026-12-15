import { test, expect } from './offline'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const name = 'studio'
test(name + ' starts from its own file', async ({ page }) => {
  const errors: string[] = []
  page.on('requestfailed', request => errors.push(request.resourceType()))
  page.on('pageerror', error => errors.push(error.message))
  await page.goto(pathToFileURL(resolve('apps', name, 'dist/index.html')).href)
  await expect(page).toHaveTitle('StemProof ' + name)
  await expect(page.getByRole('heading',{name:'Licensing studio'})).toBeVisible()
  await expect(page.getByText('Historical testnet purchases')).toBeVisible()
  await expect(page.getByRole('button',{name:/wallet/i})).toHaveCount(0)
  await page.getByRole('button',{name:'Contributor keys'}).click()
  await expect(page.getByLabel('Key role')).toBeVisible()
  await page.getByRole('button',{name:'Enter live testnet'}).click()
  await expect(page.getByLabel('Reviewed policy')).toBeVisible()
  await page.getByLabel('Reviewed policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByLabel('Validator snapshot').setInputFiles('fixtures/trust/validators.toml')
  await page.getByRole('button',{name:'Check trust files'}).click()
  await expect(page.getByText('testnet-p30-20261215',{exact:true})).toBeVisible()
  expect(await page.evaluate(() => navigator.onLine)).toBe(false)
  expect(errors).toEqual([])
})
