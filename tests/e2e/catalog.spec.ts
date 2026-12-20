import { reviewStudioCheckout } from '../setup/studioCheckout'
import { ARRANGEMENT } from '../../packages/stellar/src/deployment'
import { test, expect } from './offline'
import { studioCatalog } from '../setup/dashboard'
import { workspaceHost } from '../setup/workspaceHost'

test('Replacing a Studio preview keeps edits and checkout uses the selected campaign', async ({page}) => {
  const {app,db} = await studioCatalog()
  try {
    await workspaceHost(page,app)
    await page.goto('http://localhost/#studio')
    const button = (name:string) => page.getByRole('button',{name,exact:true})
    await button('Testnet wallet').click()
    await button('Browse recordings').click()
    await page.getByLabel('Musical pack').selectOption('First Session')
    for (const title of ['drums','bass']) {
      await page.locator('.ar-record').filter({hasText:title}).getByRole('button',{name:'Add preview'}).click()
      await expect(page.locator('.ar-record').filter({hasText:title})).toContainText('In mix')
    }
    await button('Back to mix').click()
    const gain = page.getByLabel('Gain').first()
    await gain.press('ArrowLeft')
    const value = await gain.inputValue()
    await page.locator('.ar-clip').last().click()
    await button('Find compatible').click()
    await page.getByLabel('Musical pack').selectOption('First Session')
    await page.locator('.ar-record').filter({hasText:'keys'}).getByRole('button',{name:'Add preview'}).click()
    await expect(page.locator('.ar-channel').last()).toContainText('keys')
    await expect(gain).toHaveValue(value)
    await button('Review licenses · 4 XLM').click()
    const dialog = page.getByRole('region', { name: 'Studio licensing' })
    await dialog.getByLabel('Client').fill('Rehearsal')
    await dialog.getByLabel('Campaign',{exact:true}).fill('Summer')
    await dialog.getByLabel(/I confirm the campaign/).check()
    await page.route(ARRANGEMENT.rpcUrl + '/**', route => route.abort('internetdisconnected'))
    const trust = page.waitForRequest('**/api/v3/trust')
    await button('License mix for 4 Testnet XLM').click()
    await trust
    // The isolated browser has no RPC connection. Preflight must fail without a payment.
    await expect(dialog.getByRole('alert')).toBeVisible()
    await expect(dialog.getByLabel('Campaign',{exact:true})).toHaveValue('Summer')
    await page.keyboard.press('Escape')
    await expect(button('Orders · 0')).toBeVisible()
  } finally { await db.close() }
})

test('operator rehearsal reaches three distinct payouts in the single Studio', async ({ page }) => {
  const { app, db } = await studioCatalog()
  try {
    await workspaceHost(page, app)
    await page.goto('http://localhost/#studio')
    await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible()
    await reviewStudioCheckout(page)
    await page.keyboard.press('Escape')
    await expect(page.locator('.ar-channel')).toHaveCount(3)
  } finally { await db.close() }
})
