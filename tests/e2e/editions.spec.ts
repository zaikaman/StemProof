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
