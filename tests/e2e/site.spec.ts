import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'

for (const width of [320, 1280]) {
  test(`website connects home, studio and verifier at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(pathToFileURL('apps/verifier/dist/index.html').href)
    const studio = page.getByRole('link', { name: 'Open studio' })
    const home = page.getByRole('link', { name: 'StemProof home' })
    await expect(studio).toBeInViewport({ ratio: 1 })
    await studio.click()
    await expect(page.getByRole('heading', { name: 'Licensing studio' })).toBeVisible()
    await page.getByRole('button', { name: 'Enter live testnet' }).click()
    await expect(page.getByRole('heading', { name: 'Open a testnet workspace' })).toBeVisible()
    await page.getByRole('link', { name: 'Open verifier' }).click()
    await expect(page.getByRole('heading', { name: 'Review a mix' })).toBeVisible()
    await studio.click()
    await home.click()
    await expect(page.getByRole('heading', { name: 'StemProof' })).toBeVisible()
  })
}

test('studio campaign details and signing options fit a small screen', async ({page}) => {
  await page.setViewportSize({width:320,height:760})
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.goto(pathToFileURL('apps/verifier/dist/studio/index.html').href)
  await page.getByText('Campaign A', {exact:true}).click()
  await expect(page.locator('details[open]').getByText('Transaction', {exact:true})).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await page.getByRole('button', {name:'Contributor keys'}).click()
  const passphrase = page.getByLabel('Passphrase', {exact:true})
  await passphrase.fill('temporary input')
  await page.getByRole('button', {name:'Use existing'}).click()
  await expect(passphrase).toHaveValue('')
  await expect(page.getByLabel('Encrypted key file')).toBeVisible()
  await expect(page.getByLabel('Confirm passphrase')).toHaveCount(0)
  await page.getByRole('button', {name:'Create new'}).click()
  await expect(page.getByLabel('Confirm passphrase')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
