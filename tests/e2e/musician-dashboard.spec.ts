import {readFileSync} from 'node:fs'
import { CATALOG } from '../../packages/stellar/src/deployment'
import { checkConsole } from '../setup/workspaceLayout'
import { workspaceHost } from '../setup/workspaceHost'
import { test, expect } from './offline'
import { fixture, offlineStudio, selectFiles } from './recut-fixture'
import { studioCatalog } from '../setup/dashboard'

test('musician can publish and unlist a recording while historical payouts and offline WAV evidence survive', async ({ page }, info) => {
  test.setTimeout(60000)
  const { db, app, sql } = await studioCatalog(true)
  try {
    await workspaceHost(page, app)
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.goto('http://localhost/#studio')
    await page.getByRole('button', { name: 'Testnet wallet', exact: true }).click()
    await expect(page.getByRole('button', { name: 'Disconnect' })).toBeVisible()
    await page.goto('http://localhost/#publish')
    const dialog = page.getByRole('region', { name: 'Publish recording' })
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
    await page.keyboard.press('Escape')
    await page.goto('http://localhost/#dashboard')
    await expect(page.getByText(/3\.125 XLM/)).toBeVisible()
    await page.getByRole('button', { name: 'Edit profile' }).click()
    await page.getByLabel('Display name').fill('Mira West')
    await page.getByRole('button', { name: 'Save profile' }).click()
    await expect(page.getByText('Mira West', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Unlist', exact: true }).click()
    await page.getByRole('button', { name: 'Confirm unlist' }).click()
    await expect(page.getByText('Unlisted', { exact: true }).first()).toBeVisible()
    await checkConsole(page, info, 'listings')
    // Record a CATALOG-scoped four-recording order for the same seeded recordings, with one payee credited twice.
    const { purchase } = fixture('receipts/arrangement/manifest.json')
    const { ledger, txHash: transactionHash } = fixture('receipts/arrangement/attempt.json')
    const payouts = await Promise.all(purchase.items.map(async (item: { source: string, price: string, slot: number }) => {
      const [stem] = await sql<{ id: string, payee_wallet: string }[]>`select id, payee_wallet from catalog_stems where checkout_contract=${CATALOG.checkout} and source_digest=${item.source}`
      return { stemId: stem!.id, payee: stem!.payee_wallet, priceStroops: item.price, slot: item.slot }
    }))
    await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label,item_payouts,network_id,deployment_epoch,checkout_contract,settlement_asset)
      values(${purchase.orderId},${purchase.payer},'',${transactionHash},${ledger},${payouts.map(p => p.stemId)}::uuid[],${payouts.reduce((sum,p) => sum + BigInt(p.priceStroops),0n).toString()},'',${JSON.stringify(payouts)}::jsonb,${CATALOG.networkId},${CATALOG.epoch},${CATALOG.checkout},${CATALOG.nativeSac})`
    await sql`update catalog_stems set active=false,unlisted_at=now() where id=${payouts[1]!.stemId}`
    await page.goto('http://localhost/#dashboard?wallet=' + payouts[1]!.payee)
    await page.getByRole('button', { name: 'Payouts', exact: true }).click()
    await expect(page.getByRole('link', { name: /Stellar Expert/ })).toHaveAttribute('href', 'https://stellar.expert/explorer/testnet/tx/' + transactionHash)
    await expect(page.getByRole('table')).toContainText('2 XLM')
    await expect(page.getByRole('button', { name: 'Edit profile' })).toHaveCount(0)
    await page.getByRole('table',{name:'Sales history'}).locator('summary').click()
    const csv=page.waitForEvent('download')
    await page.getByText('Export XLM CSV').click()
    const rows=readFileSync(await (await csv).path(),'utf8')
    expect(rows).toContain(transactionHash)
    expect(rows).toContain(payouts[1]!.priceStroops)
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
    await page.goto('http://localhost/#dashboard?wallet=invalid')
    await expect(page.getByRole('alert')).toContainText('Invalid wallet address. Expected a Stellar public key (G...).')
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible()
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await page.screenshot({ path: info.outputPath('dashboard-invalid-' + width + '.png'), fullPage: true })
    }
    const check = await offlineStudio(page)
    await selectFiles(page)
    await page.getByRole('button', { name: 'Verify original' }).click()
    await expect(page.getByText('Advanced timing and levels')).toBeVisible()
    check()
  } finally { await db.close() }
})
