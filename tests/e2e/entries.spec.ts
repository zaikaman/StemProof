import { test, expect } from './offline'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

for (const name of ['studio', 'verifier']) {
  test(name + ' starts from its own file', async ({ page }) => {
    const errors: string[] = []
    page.on('requestfailed', request => errors.push(request.resourceType()))
    page.on('pageerror', error => errors.push(error.message))
    await page.goto(pathToFileURL(resolve('apps', name, 'dist/index.html')).href)
    await expect(page).toHaveTitle('StemProof ' + name)
    await expect(page.locator('#root')).toBeEmpty()
    expect(await page.evaluate(() => navigator.onLine)).toBe(false)
    expect(errors).toEqual([])
  })
}
