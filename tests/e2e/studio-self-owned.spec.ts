import { readFileSync } from 'node:fs'
import { test, expect } from './offline'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test('Studio requires an external payout and preserves self-owned pricing with paid recordings', async ({ page }) => {
  const { app, db } = await studioCatalog()
  try {
    await workspaceHost(page,app)
    await page.goto('http://localhost/#studio')
    await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible()
    await page.goto('http://localhost/#publish')
    const dialog = page.getByRole('dialog').or(page.getByRole('region', { name: 'Studio licensing' })).or(page.getByRole('region', { name: 'Publish recording' })).last()
    await dialog.getByLabel('Choose recording').setInputFiles({name:'drums.wav', mimeType:'audio/wav',buffer:readFileSync('fixtures/audio/drums.wav')})
    await expect(dialog.getByText(/Original PCM preserved/)).toBeVisible()
    await dialog.getByRole('button', { name: 'Continue to details' }).click()
    await dialog.getByLabel('Artist', {exact:true}).fill('Mira')
    await dialog.getByLabel('Price in Testnet XLM').fill('3.125')
    await dialog.getByLabel('End date (00:00 UTC)').fill(new Date(Date.now() + 864000000).toISOString().slice(0,10))
    await dialog.getByRole('button', { name: 'Continue to rights & terms' }).click()
    await dialog.getByLabel(/Agreement for distribution/).fill('Licensed for this campaign and source handoff.')
    await dialog.getByLabel(/I control this recording/).check()
    await dialog.getByRole('button',{name:'Sign and publish'}).click()
    await expect(dialog.getByText('Your signed recording is listed.')).toBeVisible()
    await expect(dialog.getByText('Mira', {exact:false}).first()).toBeVisible()

    const button = (name:string|RegExp) => page.getByRole('button',{name,exact:typeof name==='string'})
    await dialog.locator('.ar-record').filter({hasText:'Mira'}).getByRole('button',{name:'Add to mix'}).click()
    await button('Back to mix').click()
    await button(/^Review licenses/).click()
    await expect(dialog).toContainText('Include a paid recording from another wallet')
    await page.keyboard.press('Escape')
    await button('Browse recordings').click()
    await page.getByLabel('Musical pack').selectOption('First Session')
    await dialog.locator('.ar-record').filter({hasText:'bass'}).getByRole('button',{name:'Add to mix'}).click()
    await button('Back to mix').click()
    await button('Review licenses · 2 XLM').click()
    await expect(dialog.locator('.ar-record')).toHaveCount(2)
    await expect(dialog).toContainText('0 XLM')
    await expect(button('License mix for 2 Testnet XLM')).toBeDisabled()
  } finally { await db.close() }
})
