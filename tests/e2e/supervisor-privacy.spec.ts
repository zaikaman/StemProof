import { expect, test } from './offline'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test('Supervisor keeps the request editable without exposing service configuration', async ({ page }, info) => {
  const { app, db } = await studioCatalog()
  try {
    await workspaceHost(page, app)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto('http://localhost/#marketplace')
    const region = page.getByRole('region', { name: 'Supervisor' })
    await page.getByRole('link', { name: 'Supervisor', exact: true }).press('Enter')
    const prompt = region.locator('textarea')
    await prompt.fill('Instrumental with a quiet introduction and drums at the reveal')
    for (const [width, height] of [[1440, 900], [1280, 720], [901, 665], [390, 844], [320, 640]] as const) {
      await page.setViewportSize({width, height})
      for (const dark of [true,false]) {
        await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), dark)
        await expect(region).not.toContainText(/Luna|CheapKeyAI|Gemini|model details|retention is unverified/i)
        await prompt.click()
        await expect(prompt).toHaveCSS('outline-style', 'none')
        await expect(prompt).toHaveCSS('box-shadow', 'none')
        expect(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight)).toBeLessThanOrEqual(0)
        expect(await region.locator('.sv-stream').evaluate(el => el.scrollHeight - el.clientHeight)).toBe(0)
        expect(await region.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
        await region.screenshot({path: info.outputPath('supervisor-' + width + '-' + dark + '.png')})
      }
    }
    const history = region.getByRole('button', {name: 'History'})
    await history.press('Enter')
    await expect(page.getByRole('dialog')).toContainText('No saved chats yet.')
    await page.keyboard.press('Escape')
    await expect(history).toBeFocused()
    await expect(prompt).toHaveValue('Instrumental with a quiet introduction and drums at the reveal')
    await prompt.fill('License these tracks for me')
    await prompt.press('Enter')
    const log = region.getByRole('log')
    await expect(log).toContainText('Which tracks')
    await page.reload()
    await expect(log).toContainText('License these tracks for me')
    await region.getByRole('button', { name: '+ New chat' }).click()
    await expect(log).toBeEmpty()
    await history.click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'License these tracks for me' }).click()
    await expect(log).toContainText('Which tracks')
    await history.click()
    page.once('dialog', confirmation => confirmation.accept())
    await dialog.getByRole('button', { name: 'Delete' }).click()
    await page.reload()
    await history.click()
    await expect(dialog).toContainText('No saved chats yet.')
  } finally { await db.close() }
})
