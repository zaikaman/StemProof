import { pathToFileURL } from 'node:url'
import { test, expect } from './offline'

test('a recording can be reviewed alone after opening comparison', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 })
  await page.goto(pathToFileURL('apps/verifier/dist/index.html').href + '#verify')
  await expect(page.getByTestId('wav-a')).toHaveCount(1)
  await page.getByRole('button', { name: 'Compare another mix' }).click()
  await expect(page.getByTestId('wav-b')).toBeVisible()
  await page.getByTestId('brief').setInputFiles('fixtures/briefs/a.json')
  await page.getByRole('button', { name: 'Use one mix' }).click()
  await expect(page.getByTestId('wav-b')).toBeHidden()
  await page.getByTestId('wav-a').setInputFiles('fixtures/masters/a.wav')
  await page.getByTestId('policy').setInputFiles('fixtures/trust/policy.json')
  await page.getByTestId('validators').setInputFiles('fixtures/trust/validators.toml')
  await expect(page.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })
  await expect(page.getByText('This mix matches your campaign brief.')).toBeInViewport()
  await page.getByRole('button', { name: 'Reset' }).press('Enter')
  await expect(page.getByLabel('Open campaign and recordings')).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Review a mix' })).toBeVisible()
})


test('separate review files remain accessible when other options are closed', async ({ page }) => {
  await page.goto(pathToFileURL('dist/verifier.html').href + '#verify')
  const options = page.getByRole('button', { name: 'More review options' })
  await expect(page.getByTestId('policy')).toBeHidden()
  await options.press('Enter')
  await expect(page.getByTestId('policy')).toBeVisible()
  await page.getByTestId('policy').setInputFiles('fixtures/trust/policy.json')
  await options.press('Space')
  await expect(page.getByText('Managed review', { exact: true })).toBeHidden()
  await expect(page.getByTestId('remove-policy')).toBeVisible()
  await expect(page.getByTestId('validators')).toBeVisible()
  await page.getByTestId('remove-policy').press('Enter')
  await expect(page.getByTestId('validators')).toBeHidden()
  await expect(options).toBeFocused()
})
