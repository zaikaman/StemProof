import {readFileSync} from 'node:fs'
import { checkConsole } from '../setup/workspaceLayout'
import { workspaceHost } from '../setup/workspaceHost'
import { test, expect } from './offline'
import { fixture, offlineStudio, selectFiles } from './recut-fixture'
import { dashboardCatalog } from '../setup/dashboard'

test('musician can revise a recording while historical payouts and offline WAV evidence survive', async ({ page }, info) => {
  test.setTimeout(60000)
  const { db, app, sql } = await dashboardCatalog()
  try {
    await workspaceHost(page, app)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('http://localhost/#publish')
    const position = async () => {
      await page.locator('.studio-heading h1').waitFor()
      await page.evaluate(() => document.fonts.ready)
      return page.locator('.studio-heading h1, .studio-heading p').evaluateAll(nodes =>
        nodes.map(node => { const { x, y } = node.getBoundingClientRect(); return [x, y] }))
    }
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 900 })
      await expect(page.getByRole('heading', { name: 'Publish a stem' })).toBeVisible()
      const publishPosition = await position()
      await page.goto('http://localhost/#dashboard')
      await expect(page.getByRole('heading', { name: 'Musician dashboard' })).toBeVisible()
      expect(await position()).toEqual(publishPosition)
      await page.goto('http://localhost/#publish')
    }
    await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible()
    await expect(page.locator('.sg-account-bar')).toHaveCount(0)
    await page.getByLabel('Choose WAV').setInputFiles('fixtures/audio/drums.wav')
    await expect(page.getByText(/Original PCM preserved/)).toBeVisible()
    await checkConsole(page, info, 'recording')
    await page.getByLabel('Title', { exact: true }).fill('Night Shift')
    await page.getByLabel('Artist', { exact: true }).fill('Mira')
    const publish = async (capture = false) => {
      await page.getByRole('button', { name: 'Review listing' }).click()
      await expect(page.getByRole('heading', { name: 'Review and sign' })).toBeFocused()
      if (capture) await checkConsole(page, info, 'review')
      await page.getByRole('button', { name: 'Publish & Sign' }).click()
      await expect(page.getByRole('heading', { name: 'Night Shift published' })).toBeFocused()
      if (capture) await checkConsole(page, info, 'published')
      await page.goto('http://localhost/#dashboard')
    }
    await page.getByRole('button', { name: 'Set license terms' }).click()
    await checkConsole(page, info, 'terms')
    await publish(true)
    await page.getByRole('button', { name: 'Edit profile' }).click()
    await page.getByLabel('Display name').fill('Mira West')
    await page.getByRole('button', { name: 'Save profile' }).click()
    await expect(page.getByText('Mira West', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Unlist', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm unlist' }).click()
    await expect(page.getByText('Unlisted', { exact: true }).first()).toBeVisible()
    await page.getByRole('link', { name: /Publish updated version/i }).click()
    await expect(page.getByLabel('Title', { exact: true })).toHaveValue('Night Shift')
    await page.getByRole('button', { name: 'Set license terms' }).click()
    await page.getByLabel('Minimum XLM').fill('3.125')
    await publish()
    await expect(page.getByText(/3\.125 XLM/)).toBeVisible()
    await page.screenshot({ path: info.outputPath('owner.png'), fullPage: true })
    await checkConsole(page, info, 'listings')
    const versions = await sql`select * from catalog_stems where seeded=false order by created_at`
    expect(versions).toHaveLength(2)
    expect(versions[1]).toMatchObject({ active: true, replaces_stem_id: versions[0]!.id, source_digest: versions[0]!.source_digest })
    expect(versions[0]!.active).toBe(false)

    await page.getByRole('link', { name: /Publish updated version/i }).first().click()
    await page.getByRole('button', { name: 'Set license terms' }).click()
    await expect(page.getByLabel('Minimum XLM')).toHaveValue('3.125')
    await page.getByLabel('Minimum XLM').fill('4')
    await publish()
    await expect(page.getByText('1 available · 0 scheduled · 0 expired · 2 unlisted')).toBeVisible()
    const [replacement] = await sql`select replaces_stem_id from catalog_stems where active and not seeded`
    expect(replacement!.replaces_stem_id).toBe(versions[1]!.id)
    // Replay the recorded buyer's actual three payouts, separately from the new session key.
    const { purchase, transactionHash } = fixture('receipts/a/order.json')
    const { ledger } = fixture('receipts/a/capture.json')
    const payouts = await Promise.all(purchase.items.map(async (item: { grantSignature: string, payee: string, price: string, slot: number }) => {
      const [stem] = await sql`select id from catalog_stems where grant_signature=${item.grantSignature}`
      return { stemId: stem!.id, payee: item.payee, priceStroops: item.price, slot: item.slot }
    }))
    await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label,item_payouts)
      values(${purchase.orderId},${purchase.payer},'',${transactionHash},${ledger},${payouts.map(p => p.stemId)}::uuid[],${payouts.reduce((sum,p) => sum + BigInt(p.priceStroops),0n).toString()},'',${JSON.stringify(payouts)}::jsonb)`
    await sql`update catalog_stems set active=false,unlisted_at=now() where id=${payouts[0]!.stemId}`
    await page.goto('http://localhost/#dashboard?wallet=' + payouts[0]!.payee)
    await page.getByRole('button', { name: 'Payouts', exact: true }).click()
    await expect(page.getByRole('link', { name: /Stellar Expert/ })).toHaveAttribute('href', 'https://stellar.expert/explorer/testnet/tx/' + transactionHash)
    await expect(page.getByRole('table')).toContainText('2 XLM')
    await expect(page.getByRole('button', { name: 'Edit profile' })).toHaveCount(0)
    await page.getByRole('table',{name:'Sales history'}).locator('summary').click()
    const csv=page.waitForEvent('download')
    await page.getByText('Export payouts CSV').click()
    const rows=readFileSync(await (await csv).path(),'utf8')
    expect(rows).toContain(transactionHash)
    expect(rows).toContain(payouts[0]!.priceStroops)
    await page.getByText(/Monthly earnings by recording/).click()
    const sale = page.locator('.md-sale-details')
    await expect(sale.getByRole('button', { name: 'Order ID' })).toBeVisible()
    await expect(sale.getByRole('button', { name: 'Buyer wallet' })).toBeVisible()
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await sale.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: info.outputPath('dashboard-' + width + '.png'), fullPage: true })
    }
    const check = await offlineStudio(page)
    await selectFiles(page)
    await page.getByRole('button', { name: 'Verify original' }).click()
    await expect(page.getByText('Advanced timing and levels')).toBeVisible()
    check()
  } finally { await db.close() }
})
