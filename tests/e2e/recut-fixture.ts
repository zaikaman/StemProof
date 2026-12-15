import type { Page } from '@playwright/test'
import { pathToFileURL } from 'node:url'
import { readFileSync } from 'node:fs'
import { expect } from './offline'

export const jsonFile = (data: unknown) => ({
  name: 'input.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
})

export const fixture = (path: string) => JSON.parse(readFileSync('fixtures/' + path, 'utf8'))

export async function offlineStudio(page: Page) {
  const attempts: string[] = []
  await page.exposeFunction('recordExternalAccess', (name: string) => attempts.push(name))
  await page.addInitScript(() => {
    for (const name of ['freighter', 'stellar', 'varial', 'indexedDB']) {
      Object.defineProperty(window, name, { get() {
        void (window as unknown as { recordExternalAccess: (s: string) => void }).recordExternalAccess(name)
        throw Error('Unexpected access to ' + name)
      } })
    }
    window.addEventListener('message', event => {
      if (/freighter|varial|wallet/i.test(JSON.stringify(event.data) ?? ''))
        void (window as unknown as { recordExternalAccess: (s: string) => void }).recordExternalAccess('wallet')
    })
  })
  await page.goto(pathToFileURL('dist/studio-offline.html').href)
  await expect(page.getByRole('heading', { name: 'Offline studio' })).toBeVisible()
  return () => expect(attempts).toEqual([])
}
export async function selectFiles(page: Page, policy: unknown = fixture('trust/policy.json')) {
  await page.getByLabel('Production WAV').setInputFiles('fixtures/masters/a.wav')
  await page.getByLabel('Client brief').setInputFiles('fixtures/briefs/a.json')
  await page.getByLabel('Trust policy').setInputFiles(jsonFile(policy))
  await page.getByLabel('Validators').setInputFiles('fixtures/trust/validators.toml')
}
