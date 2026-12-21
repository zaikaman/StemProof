import { chromium, expect } from '@playwright/test'
import { hash } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export async function checkDemo(origin) {
  const browser = await chromium.launch()
  const directory = await mkdtemp(join(tmpdir(), 'stemproof-demo-'))
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' })
    const external = []
    await page.route(/^https?:/, route => {
      if (new URL(route.request().url()).origin === origin) return route.continue()
      external.push(route.request().url())
      return route.abort()
    })
    page.setDefaultTimeout(15000)
    const button = name => page.getByRole('button', { name, exact: true })
    const visible = locator => locator.waitFor({ state: 'visible' })
    await page.goto(origin + '/#listen')
    await button('View receipt for Master A').click()
    const receipt = page.getByRole('dialog')
    await visible(receipt.getByText('Matched transfers'))
    await expect(receipt.locator('tbody tr')).toHaveCount(3)
    await page.keyboard.press('Escape')
    await button('Play').click()
    await button('Play Master B').click()
    await expect.poll(() => page.getByLabel('Playback position').inputValue()).not.toBe('0')
    await button('Pause Master B').click()
    await button('Check both licenses').click()
    await visible(page.getByText('Master A matches the brief for Campaign A.'))
    await button('Try another campaign').click()
    await button('Campaign B').click()
    await visible(page.getByText('Master B matches the brief for Campaign B.'))
    const [report] = await Promise.all([
      page.waitForEvent('download'),
      button('Download matching report · Master B').click(),
    ])
    expect((await readFile(await report.path())).subarray(0, 5).toString()).toBe('%PDF-')
    await button('Change one sample in Master B').click()
    await visible(page.getByRole('row', { name: 'Audio Pass Fail' }))
    await visible(page.getByRole('row', { name: 'Payments Pass Pass' }))
    await button('Restore Master B').click()
    await visible(page.getByText('Master B matches the brief for Campaign B.'))
    await page.goto(origin + '/#developers')
    await expect(page.locator('.dev-output h2')).toContainText('Pass')
    await page.getByRole('button', { name: /^Northstar Winter\b/ }).click()
    await expect(page.locator('.dev-output h2')).toContainText('Fail')
    const [sdk] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('link', { name: 'Download SDK' }).click(),
    ])
    const sums = await (await fetch(origin + '/integrations/SHA256SUMS')).text()
    expect(hash('sha256', await readFile(await sdk.path()))).toBe(sums.split(' ')[0])
    await page.goto(origin + '/#marketplace')
    const cards = page.locator('.mp-card')
    await visible(cards.first())
    await cards.first().getByRole('button', { name: /^Play / }).click()
    await visible(cards.first().getByRole('button', { name: /^Pause / }))
    await cards.first().getByRole('button', { name: 'Add to Studio' }).click()
    await button('Add to project').click()
    await button('Open project').click()
    await visible(page.locator('.ar-channel').first())

    const verifier = join(directory, 'verifier.html')
    const response = await fetch(origin + '/downloads/verifier.html')
    await writeFile(verifier, Buffer.from(await response.arrayBuffer()))
    await page.context().setOffline(true)
    await page.goto(pathToFileURL(verifier).href)
    for (const [id, path] of Object.entries({
      policy: 'trust/policy.json', validators: 'trust/validators.toml',
      brief: 'briefs/a.json', 'wav-a': 'masters/a.wav',
    })) await page.getByTestId(id).setInputFiles('fixtures/' + path)
    await expect(page.getByTestId('status-a')).toContainText('Pass', { timeout: 15000 })
    expect(external).toEqual([])
    console.log('Verified playback, campaign switch, PDF, tamper, restore, catalog and disconnected verifier.')
  } finally {
    await browser.close()
    await rm(directory, { recursive: true, force: true })
  }
}
