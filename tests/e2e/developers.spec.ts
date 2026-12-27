import { readFile } from 'node:fs/promises'
import { test, expect } from './offline'
import { dashboardCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test('developer intake separates payment from permission and verifies private files locally', async ({ page }, info) => {
  test.setTimeout(90000)
  const { db, app } = await dashboardCatalog()
  try {
    await workspaceHost(page, app)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('http://localhost/#developers')
    const main = page.locator('main')
    const verdict = main.getByRole('status').first()
    await expect(verdict).toContainText('Pass')
    const vectors = main.getByRole('region', { name: 'Version 4 test vectors' })
    for (const [name, reason] of [
      ['Hybrid grant', 'PQ_MATCH'], ['USDC treasury', 'MUXED_PAYEE_MATCH'],
      ['Delegated purchase', 'DELEGATION_VALID'], ['No view key', 'VIEW_KEY_MISSING'],
      ['Matching key', 'CONFIDENTIAL_MATCH'], ['Wrong key', 'CONFIDENTIAL_MISMATCH'],
      ['Matching brief', 'ZK_PROOF_MATCH'], ['Wrong brief', 'ZK_INPUT_MISMATCH'],
    ] as const) {
      const button = vectors.getByRole('button', { name, exact: true })
      await button.press('Enter')
      await expect(vectors.getByRole('status')).toContainText(reason)
      await expect(button).toBeFocused()
    }
    await expect(verdict).toContainText('Pass')
    await main.getByText('Northstar Winter').click()
    await expect(verdict).toContainText('Fail')
    await expect(main.getByText('CAMPAIGN_MISMATCH', { exact: true })).toBeVisible()
    await expect(main.locator('.check-group').filter({ hasText: 'Stellar settlement' })).toContainText('Pass')
    const download = page.waitForEvent('download')
    await main.getByText('Save JSON').click()
    const report = JSON.parse(await readFile(await (await download).path(), 'utf8'))
    expect(report.overall).toBe('fail')
    expect(report.context.transfers).toHaveLength(3)
    for (const width of [1440, 960, 780, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      for (const theme of ['light','dark']) {
        if (await page.locator('html.dark').count() !== Number(theme === 'dark'))
          await page.getByRole('button', { name: 'Toggle color theme' }).click()
        await page.evaluate(() => document.fonts.ready)
        expect(await main.evaluate(m => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(1)
        if (width === 1440 || width <= 390)
          await page.screenshot({ path: info.outputPath(width + theme + '.png'), fullPage: true })
      }
    }
    for (const button of await main.getByRole('button', { name: 'Details' }).all()) {
      await button.click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(button).toBeFocused()
    }
    for (const summary of await main.locator('summary').all()) {
      await summary.press('Enter')
      expect(await main.evaluate(m => m.scrollWidth - m.clientWidth)).toBeLessThanOrEqual(1)
    }
    await page.screenshot({ path: info.outputPath('expanded.png'), fullPage: true })
    const copy = main.locator('.dev-copy-btn').first()
    await copy.press('Enter')
    await expect(copy).toHaveText(/Copied|Selected/)
    await expect(copy).toHaveText('Copy')
    await main.getByText('Master B', { exact: true }).first().click()
    await expect(verdict).toContainText('Pass')
    await main.getByRole('tab', { name: 'Testnet replay' }).press('ArrowRight')
    await main.getByLabel('Master WAV').setInputFiles('fixtures/briefs/a.json')
    await expect(main.getByRole('alert')).toContainText('RIFF')
    await main.getByRole('button', { name: 'Retry' }).click()
    await expect(main.getByRole('alert')).toContainText('RIFF')
    await main.getByLabel('Master WAV').setInputFiles('fixtures/masters/stripped.wav')
    await main.getByLabel('Campaign brief').setInputFiles('fixtures/briefs/a.json')
    await main.getByLabel('Trust policy').setInputFiles('fixtures/trust/policy.json')
    await main.getByLabel('Validators', { exact: true }).setInputFiles('fixtures/trust/validators.toml')
    await expect(verdict).toContainText('Unknown')
    await main.getByLabel('Evidence backup').setInputFiles('fixtures/masters/a.stpf')
    await expect(verdict).toContainText('Pass')
    await main.getByText('Remove backup').click()
    await expect(verdict).toContainText('Unknown')
  } finally { await db.close() }
})
