import type { Page } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { expect } from './offline'

export async function reviewPage(page: Page) {
  await page.goto(pathToFileURL('dist/verifier.html').href + '#verify')
  for (const [id, file] of [
    ['policy', 'trust/policy.json'],
    ['validators', 'trust/validators.toml'],
    ['brief', 'briefs/a.json'],
  ] as const)
    await page.getByTestId(id).setInputFiles('fixtures/' + file)
}
export async function outcome(page: Page, slot: string, status: string) {
  await expect(page.getByTestId('status-' + slot)).toContainText(status, { timeout: 20000 })
}
