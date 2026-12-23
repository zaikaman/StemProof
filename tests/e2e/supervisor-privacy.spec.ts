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
    const toggle = region.getByRole('button', { name: 'Supervisor', exact: true })
    await toggle.press('Enter')
    const prompt = region.locator('textarea')
    await prompt.fill('Instrumental with a quiet introduction and drums at the reveal')
    for (const width of [1440, 901, 390, 320]) {
      await page.setViewportSize({width, height: 920})
      for (const dark of [true,false]) {
        await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), dark)
        await expect(region).not.toContainText(/Luna|CheapKeyAI|Gemini|model details|retention is unverified/i)
        expect(await region.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
        await region.screenshot({path: info.outputPath('supervisor-' + width + '-' + dark + '.png')})
      }
    }
    await prompt.press('Escape')
    await expect(toggle).toBeFocused()
  } finally { await db.close() }
})
