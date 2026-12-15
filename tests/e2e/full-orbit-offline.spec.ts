import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'

const site = pathToFileURL('dist/product/studio/index.html').href

test('judges can start without login and keep reviewing when collaboration is unavailable', async ({ page }) => {
  await page.goto(site + '#listen')
  await expect(page.getByRole('button', { name: 'Check both licenses' })).toBeVisible()
  await page.goto(site + '#team')
  await expect(page.getByText('Collaborate with local files')).toBeVisible()
  await expect(page.getByText(/Team sign-in and sharing are unavailable/)).toBeVisible()
  await expect(page.getByText('Sign in with email')).toHaveCount(0)
  await page.getByRole('link', { name: /Prepare requests/ }).click()
  await expect(page).toHaveURL(/#projects$/)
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

test('five independent profiles open the real build without shared storage', async ({ browser }) => {
  const { withProfiles } = await import('./full-orbit-profiles')
  await withProfiles(browser, { offline: true }, async (pages, home) => {
    for (const [role, page] of Object.entries(pages)) {
      await page.goto(home + '#verify')
      await expect(page.getByTestId('wav-a')).toBeAttached()
      expect(await page.evaluate(name => {
        const prior = localStorage.getItem('profile-test')
        localStorage.setItem('profile-test', name)
        return prior
      }, role)).toBeNull()
    }
    await pages.client.getByTestId('wav-a').setInputFiles('fixtures/masters/a.wav')
    await expect(pages.client.getByTestId('status-a')).toContainText('Unknown')
    await expect(pages.reviewer.getByTestId('wav-a')).toHaveValue('')
  })
})
