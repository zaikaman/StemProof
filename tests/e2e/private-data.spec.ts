import { test, expect } from './offline'
import { readFileSync } from 'node:fs'
import { paidStudio } from './studio-fixture'
import { checkoutFixture } from './checkout/fixture'

test('canaries stay out of public XDR, collector requests and logs, and private exports contain only their intended fields', async ({
  page,
  context,
}, info) => {
  test.setTimeout(90_000)
  const fixture = await checkoutFixture(context, info)
  try {
    await fixture.open(page)
    await page.evaluate(() => window.checkout.approveAndInterrupt())
    expect(await page.evaluate(() => window.checkout.inventory())).toEqual({
      publicClean: true,
      journalClean: true,
      privateTermsPreserved: true,
      files: 1,
      fields: ['attempts', 'privateTerms', 'profile', 'purchase', 'schema'],
    })
    expect(fixture.requests()).toBe(1)
    expect(fixture.publicClean()).toBe(true)
    expect(fixture.sends()).toBe(0)
  } finally {
    fixture.close()
  }
})

test('listening export contains exactly PCM and no local names or agreements', async ({ page }) => {
  await paidStudio(page)
  const canary = crypto.randomUUID()
  const leaks: string[] = []
  page.on('console', (m) => {
    if (m.text().includes(canary)) leaks.push('console')
  })
  page.on('pageerror', () => leaks.push('error'))
  const brief = JSON.parse(readFileSync('fixtures/briefs/a.json', 'utf8'))
  await page
    .getByLabel('Client brief JSON')
    .setInputFiles({
      name: canary + '.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ ...brief, label: canary })),
    })
  await expect(page.getByLabel('Signed private WAV')).toBeEnabled()
  await page
    .getByLabel('Signed private WAV')
    .setInputFiles({
      name: canary + '.wav',
      mimeType: 'audio/wav',
      buffer: readFileSync('fixtures/masters/a.wav'),
    })
  const saved = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Download listening WAV' }).click()
  const download = await saved
  expect(readFileSync(await download.path()).equals(readFileSync('fixtures/masters/stripped.wav'))).toBe(true)
  expect(page.url() + download.suggestedFilename()).not.toContain(canary)
  expect(leaks).toEqual([])
})
