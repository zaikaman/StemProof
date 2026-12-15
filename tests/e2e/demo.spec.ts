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
  await page.goto(pathToFileURL('dist/product/studio/studio/index.html').href + '#examples')
  await page.getByRole('button', { name: 'Load recordings' }).click()
  await expect(page.locator('audio')).toHaveCount(3)
})
