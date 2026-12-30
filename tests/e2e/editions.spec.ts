import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { expect, test } from './offline'

test('delivery brief pins a specific Spring export offline', async ({ page }, info) => {
  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#verify')
  await page.getByLabel('Open campaign and recordings').setInputFiles([
    'fixtures/briefs/a.json', 'fixtures/trust/policy.json', 'fixtures/trust/validators.toml',
  ])
  const panel = page.locator('.batch-check')
  await panel.locator('summary').first().click()
  await panel.locator('input[accept=".wav,.flac,.stpf"]').setInputFiles(['fixtures/masters/a.wav', 'fixtures/masters/recut.wav'])
  await panel.locator('.delivery-spec summary').click()
  await panel.getByRole('group', { name: /recut.wav/ }).getByLabel('Approval').selectOption('approved')
  const check = async (name: string) => {
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 860 })
      await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), width === 1440 || width === 320)
      await panel.screenshot({ path: info.outputPath(name + width + '.png') })
      expect(await panel.evaluate(e => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
    }
  }
  await check('spec')
  const result = page.waitForEvent('download')
  await panel.getByRole('button', { name: 'Download delivery brief' }).click()
  const path = info.outputPath('delivery.json')
  await (await result).saveAs(path)
  await page.getByTestId('brief').setInputFiles(path)
  const rows = panel.locator('.batch-row')
  await expect(rows.first()).toContainText('Approved edition · Fail')
  await expect(rows.first()).toContainText('Payment · Pass')
  await expect(rows.first()).toContainText('Deliver · No')
  await expect(rows.last()).toContainText('Deliver · Yes')
  await check('matrix')
})

test('batch recovers stripped masters by digest and refuses ambiguous dual-campaign backups', async ({ page }) => {
  await page.goto(pathToFileURL('dist/product/studio/index.html').href + '#verify')
  await page.getByLabel('Open campaign and recordings').setInputFiles([
    'fixtures/briefs/a.json', 'fixtures/trust/policy.json', 'fixtures/trust/validators.toml',
  ])
  const panel = page.locator('.batch-check')
  await panel.locator('summary').first().click()
  const aStpf = readFileSync('fixtures/masters/a.stpf')
  const input = panel.locator('input[accept=".wav,.flac,.stpf"]')
  await input.setInputFiles([
    { name: 'stripped.wav', mimeType: 'audio/wav', buffer: readFileSync('fixtures/masters/stripped.wav') },
    { name: 'unrelated-one.stpf', mimeType: 'application/octet-stream', buffer: aStpf },
    { name: 'unrelated-copy.stpf', mimeType: 'application/octet-stream', buffer: aStpf },
  ])
  const row = panel.locator('.batch-row').first()
  await expect(row).toContainText('Campaign & rights · Pass')
  await expect(row).toContainText('Payment · Pass')
  const bWav = readFileSync('fixtures/masters/b.wav')
  let off = 12
  let bStpf: Buffer | undefined
  while (off + 8 <= bWav.length) {
    const id = bWav.subarray(off, off + 4).toString('ascii')
    const len = bWav.readUInt32LE(off + 4)
    if (id === 'stpf') { bStpf = bWav.subarray(off + 8, off + 8 + len); break }
    off += 8 + len + (len & 1)
  }
  await input.setInputFiles([
    { name: 'stripped.wav', mimeType: 'audio/wav', buffer: readFileSync('fixtures/masters/stripped.wav') },
    { name: 'unrelated-one.stpf', mimeType: 'application/octet-stream', buffer: aStpf },
    { name: 'winter-other.stpf', mimeType: 'application/octet-stream', buffer: bStpf! },
  ])
  await expect(panel.locator('.batch-row').first()).toContainText('Multiple backups match this audio')
})
