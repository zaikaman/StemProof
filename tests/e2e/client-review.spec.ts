import { extract } from './pdf-text'
import {createHash} from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve, sep } from 'node:path'
import { orderDigest } from '@stemproof/generated/stemproof.js'
import { test, expect } from './offline'
import { checkConsole, checkWorkspaceLayout } from '../setup/workspaceLayout'
import { withDeliveryReplay } from '../setup/deliveryReplay'

test('review sharing keeps the latest versions visible and identifies selections on other pages', async ({ page }, info) => {
  await withDeliveryReplay(page, info, async () => {
    await page.goto('http://localhost/?versionPages#studio')
    await page.getByRole('button', { name: 'Share review' }).click()
    const dialog = page.getByRole('dialog')
    const versions = dialog.getByRole('navigation', { name: 'Saved versions pagination' })
    await expect(dialog.getByRole('checkbox', { name: /Full mix/ })).toBeChecked()
    await expect(dialog.getByRole('checkbox', { name: /Soft bass/ })).toBeChecked()
    await versions.getByRole('button', { name: 'Next page' }).click()
    await expect(dialog.getByText(/Also sharing V7 · Soft bass, V8 · Full mix/)).toBeVisible()
    await dialog.getByRole('checkbox', { name: /Early take 1/ }).check()
    await versions.getByRole('button', { name: 'Previous page' }).click()
    await expect(dialog.getByText('Also sharing V1 · Early take 1')).toBeVisible()
  })
})

test('a private client compares, comments, approves and verifies before revocation', async ({ page, browser }, info) => {
  test.setTimeout(120000)
  await withDeliveryReplay(page, info, async ({ app, sql }) => {
    page.setDefaultTimeout(10000)
    await page.goto('http://localhost/#studio')
    await page.getByRole('button', { name: 'Share review' }).waitFor()
    const wallet = await page.locator('body').getAttribute('data-owner')
    // Mirror the historical order under the disposable signer in this isolated database only.
    const { purchase, transactionHash } = JSON.parse(readFileSync('fixtures/receipts/a/order.json', 'utf8'))
    const digest = Buffer.from(orderDigest(Buffer.from(JSON.stringify(purchase)))).toString('hex')
    const { ledger } = JSON.parse(readFileSync('fixtures/receipts/a/capture.json', 'utf8'))
    await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
      values(${purchase.orderId},${wallet},${digest},${transactionHash},${ledger},'{}',
      ${purchase.items.reduce((sum: number, i: { price: string }) => sum + Number(i.price), 0)},'')`
    const share = page.getByRole('button', { name: 'Share review' })
    await share.click()
    const dialog = page.getByRole('dialog')
    const firstVersion = dialog.getByRole('checkbox', { name: /Soft bass/ })
    await firstVersion.uncheck()
    await expect(dialog.getByText(/Excluded/)).toBeVisible()
    await firstVersion.check()
    await expect(dialog.getByText(/Excluded/)).toHaveCount(0)
    await dialog.screenshot({ path: info.outputPath('producer.png') })
    await dialog.getByLabel('Licensed delivery').selectOption({ index: 1 })
    await dialog.getByLabel('Private licensed WAV').setInputFiles('fixtures/masters/a.wav')
    await checkWorkspaceLayout(page, info, 'share-license')
    await dialog.getByLabel('Allow export of the approved preview').check()
    await dialog.getByText('Create link').click()
    const link = await dialog.getByLabel('Private link').inputValue({ timeout: 20000 })
    expect(link).toMatch(/^http:\/\/localhost\/#review\/[\w-]{43}$/)
    const client = await browser.newPage()
    client.setDefaultTimeout(10000)
    try {
      const root = resolve('dist/product/studio')
      await client.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url())
        if (url.origin !== 'http://localhost') return route.abort()
        if (url.pathname.startsWith('/api/')) {
          const response = await app.request(req.url(), { method: req.method(), body: req.postDataBuffer() ? new Uint8Array(req.postDataBuffer()!) : null })
          return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
        }
        const path = resolve(root, url.pathname.slice(1) || 'index.html')
        if (!path.startsWith(root + sep)) return route.abort()
        return route.fulfill({ path })
      })
      await client.goto(link)
      const button = (name: string) => client.getByRole('button', { name, exact: true })
      await button('Play').waitFor()
      await checkWorkspaceLayout(client, info, 'review')
      await checkConsole(client, info, 'client')
      await button('Play').press('Enter')
      await button('Pause').press('Space')
      await expect(button('V1 · Soft bass')).toBeVisible()
      await expect(button('V2 · Full mix')).toBeVisible()
      await button('Tutorial').click()
      await client.getByRole('dialog').getByRole('button', { name: /Compare versions/ }).click()
      await button('Show in Client review').click()
      await expect(client.locator('[data-guided]')).toHaveAttribute('aria-label', 'Mix versions')
      await client.getByRole('button', { name: /Full mix/ }).click()
      await expect(client.getByLabel('Tutorial practice')).toContainText('Another version is selected')
      await button('Pause tutorial').click()
      await expect(button('V2 · Full mix')).toHaveAttribute('aria-pressed', 'true')
      await button('Play').click()
      await button('Pause').click()
      const seek = client.getByLabel('Playback position')
      await seek.press('Home')
      for (let i = 0; i < 4; i++) await seek.press('ArrowRight')
      await client.getByLabel('Your name').fill('Alex')
      await client.getByLabel('Comment').fill('Keep this transition')
      await button('Post at 0:04').click()
      await expect(client.getByText('Keep this transition')).toBeVisible()
      await seek.press('Home')
      await button('Jump to 0:04 by Alex').click()
      await expect(seek).toHaveValue('4')
      await client.getByLabel('Your name').fill('Анна 山田あき 张伟 علي حسن')
      await button('Listen').click()
      await button('Approve').click()
      await expect(dialog.locator('p').filter({hasText:/Approved/}).first()).toBeVisible({ timeout: 15000 })
      await expect(dialog.getByText(/Keep this transition/)).toBeVisible()
      await client.getByText(/Decision history/).click()
      const exportFile=async(name:string)=>{
        const event=client.waitForEvent('download', { timeout: 90000 })
        await button(name).click()
        return readFileSync(await (await event).path())
      }
      const receipt=JSON.parse((await exportFile('Save JSON')).toString())
      expect(receipt.event.versionNumber).toBe(2)
      expect(receipt.event.editionDigest).toBeTruthy()
      expect(receipt.event.previewHash).toBe(createHash('sha256').update(await exportFile('Save approved preview')).digest('hex'))
      const pdf = await extract(await exportFile('Save PDF'))
      for (const name of ['Анна', '山田あき', '张伟', 'علي', 'حسن']) expect(pdf).toContain(name)
      await client.getByText(/Decision history/).click()
      await button('V1 · Soft bass').click()
      await expect(client.getByText(/Approving V1 · Soft bass will lock downloads/)).toBeVisible()
      await button('Approve').click()
      const mismatch = client.getByRole('alert').filter({ hasText: 'Approved version does not match the licensed download' })
      await expect(mismatch).toContainText('You approved V1 · Soft bass')
      await expect(mismatch).toContainText('licensed delivery on this link is V2 · Full mix')
      await button('Delivery').click()
      await client.locator('.delivery-status summary').click()
      await expect(client.locator('.delivery-status')).toContainText('Locked')
      await expect(client.locator('.delivery-status')).toContainText('Confirmation required')
      await expect(button('Download private licensed WAV')).toBeDisabled()
      await expect(button('Download listening WAV')).toBeDisabled()
      const listeningPath = '/api/v2/reviews/' + link.split('/').at(-1) + '/listening'
      expect((await app.request(listeningPath)).status).toBe(403)
      await expect(button('Download brief')).toBeDisabled()
      await expect(client.locator('.cr-delivery')).toContainText('Approval mismatch. Downloads are locked.')
      await checkConsole(client, info, 'locked')
      await button('V2 · Full mix').click()
      await button('Listen').click()
      await button('Approve').click()
      await expect(mismatch).toHaveCount(0)
      await expect(button('Delivery')).toBeVisible()
      await button('Delivery').click()
      await expect(button('Download private licensed WAV')).toBeEnabled()
      await expect(button('Download private licensed WAV')).toHaveAccessibleDescription(/original recordings.*agreements/)
      for (const name of ['Download listening WAV', 'Download private licensed WAV', 'Download review kit']) {
        const download = client.waitForEvent('download')
        await client.getByText(name, { exact: true }).click()
        const bytes = readFileSync(await (await download).path())
        if (name === 'Download listening WAV') expect(bytes.equals(readFileSync('fixtures/masters/stripped.wav'))).toBe(true)
        else if (name.endsWith('WAV')) expect(bytes.equals(readFileSync('fixtures/masters/a.wav'))).toBe(true)
        else expect(bytes.toString('utf8', 0, 18)).toBe('STEMPROOF-REVIEW-1')
      }
      await client.locator('.fc-scroll-area').evaluate(el => el.scrollTop = 0)
      await client.evaluate(() => window.scrollTo(0, 0))
      await client.setViewportSize({ width: 1440, height: 960 })
      await client.screenshot({ path: info.outputPath('review.png'), fullPage: true })
      await button('Toggle color theme').click()
      await client.setViewportSize({ width: 375, height: 800 })
      await client.evaluate(() => window.scrollTo(0, 0))
      await client.screenshot({ path: info.outputPath('phone.png'), fullPage: true })
      expect(await client.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
      await client.getByText('Verify deliverable in offline verifier', { exact: true }).click()
      await expect(client.getByText(/Matches producer-supplied brief/).first()).toBeVisible()
      await dialog.getByLabel('Close review').click()
      await share.click()
      await dialog.getByText('Refresh all links with wallet').click()
      await expect(dialog.locator('p').filter({hasText:/Approved/}).first()).toBeVisible()
      await expect(dialog.getByText('Licensed delivery · V2 · Full mix')).toBeVisible()
      await expect(dialog.getByLabel('Private link')).toHaveCount(0)
      await dialog.getByText('Revoke link').click()
      await expect(dialog.getByText('Revoked', {exact:true})).toBeVisible()
      const gone = client.waitForResponse(r => r.status() === 410)
      await client.goto(link)
      await gone
      expect((await app.request(listeningPath)).status).toBe(410)
      await expect(client.getByText('Review unavailable')).toBeVisible()
    } finally { await client.close() }
  })
})

test('client review reconciles live changes, preserves drafts and playback, and alerts on superseded decisions', async ({ page, browser }, info) => {
  test.setTimeout(90000)
  await withDeliveryReplay(page, info, async ({ app, sql }) => {
    page.setDefaultTimeout(10000)
    await page.goto('http://localhost/#studio')
    await page.getByRole('button', { name: 'Share review' }).waitFor()
    const wallet = await page.locator('body').getAttribute('data-owner')
    const { purchase, transactionHash } = JSON.parse(readFileSync('fixtures/receipts/a/order.json', 'utf8'))
    const digest = Buffer.from(orderDigest(Buffer.from(JSON.stringify(purchase)))).toString('hex')
    const { ledger } = JSON.parse(readFileSync('fixtures/receipts/a/capture.json', 'utf8'))
    await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
      values(${purchase.orderId},${wallet},${digest},${transactionHash},${ledger},'{}',
      ${purchase.items.reduce((sum: number, i: { price: string }) => sum + Number(i.price), 0)},'')`
    await page.getByRole('button', { name: 'Share review' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Licensed delivery').selectOption({ index: 1 })
    await dialog.getByLabel('Private licensed WAV').setInputFiles('fixtures/masters/a.wav')
    await dialog.getByText('Create link').click()
    const link = await dialog.getByLabel('Private link').inputValue({ timeout: 20000 })

    const root = resolve('dist/product/studio')
    let failFirstGet = false
    let clientGetCount = 0
    const mountReview = async (target: typeof page, trackClientGets = false) => {
      await target.route('**/*', async route => {
        const req = route.request(), url = new URL(req.url())
        if (url.origin !== 'http://localhost') return route.abort()
        if (url.pathname.startsWith('/api/')) {
          if (trackClientGets && req.method() === 'GET' && /^\/api\/v2\/reviews\/[\w-]{43}$/.test(url.pathname)) {
            clientGetCount += 1
            if (failFirstGet) {
              return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Temporary outage' }) })
            }
          }
          const response = await app.request(req.url(), {
            method: req.method(),
            body: req.postDataBuffer() ? new Uint8Array(req.postDataBuffer()!) : null,
          })
          return route.fulfill({
            status: response.status,
            headers: Object.fromEntries(response.headers),
            body: Buffer.from(await response.arrayBuffer()),
          })
        }
        const path = resolve(root, url.pathname.slice(1) || 'index.html')
        if (!path.startsWith(root + sep)) return route.abort()
        return route.fulfill({ path })
      })
      await target.goto(link)
      await target.getByRole('button', { name: 'Play', exact: true }).waitFor()
    }

    const reviewerOne = await browser.newPage()
    const reviewerTwo = await browser.newPage()
    reviewerOne.setDefaultTimeout(10000)
    reviewerTwo.setDefaultTimeout(10000)
    try {
      await mountReview(reviewerOne, true)
      await mountReview(reviewerTwo, false)

      await expect(reviewerOne.locator('.cr-sync-status')).toContainText(/Updated /)
      await reviewerOne.getByRole('button', { name: /Full mix/ }).click()
      await reviewerOne.getByLabel('Your name').fill('Alex')
      await reviewerOne.getByLabel('Comment').fill('Initial note from Alex')
      await reviewerOne.getByRole('button', { name: /^Post at / }).click()
      await expect(reviewerOne.getByText('Initial note from Alex', { exact: true })).toBeVisible()

      await reviewerOne.getByRole('button', { name: 'Listen', exact: true }).click()
      const seek = reviewerOne.getByLabel('Playback position')
      await seek.press('Home')
      for (let i = 0; i < 3; i++) await seek.press('ArrowRight')
      await expect(seek).toHaveValue('3')
      await reviewerOne.getByRole('button', { name: 'Approve', exact: true }).click()
      await expect(reviewerOne.locator('.cr-verdict')).toContainText('Approved · V2 · Full mix · Alex')

      // Keep unsent drafts and playback position in Reviewer 1's open tab.
      await reviewerOne.getByLabel('Comment').fill('Unsent draft comment')
      await reviewerOne.getByLabel('Decision note (optional)').fill('Unsent follow-up note')

      // Reviewer 2 resolves Alex's comment, posts feedback on V2, and supersedes Alex's decision.
      await reviewerTwo.getByRole('button', { name: /Full mix/ }).click()
      await reviewerTwo.getByRole('button', { name: /^Comments/ }).click()
      await expect(reviewerTwo.getByText('Initial note from Alex', { exact: true })).toBeVisible({ timeout: 8000 })
      await reviewerTwo.getByRole('button', { name: 'Resolve', exact: true }).click()
      await expect(reviewerTwo.getByRole('button', { name: 'Reopen', exact: true })).toBeVisible()
      await reviewerTwo.getByLabel('Your name').fill('Sam')
      await reviewerTwo.getByLabel('Comment').fill('Please soften the snare')
      await reviewerTwo.getByRole('button', { name: /^Post at / }).click()
      await expect(reviewerTwo.getByText('Please soften the snare', { exact: true })).toBeVisible()
      await reviewerTwo.getByRole('button', { name: /Soft bass/ }).click()
      await reviewerTwo.getByRole('button', { name: 'Listen', exact: true }).click()
      await reviewerTwo.getByLabel('Decision note (optional)').fill('Needs warmer intro')
      await reviewerTwo.getByRole('button', { name: 'Request changes', exact: true }).click()
      await expect(reviewerTwo.locator('.cr-verdict')).toContainText('Changes requested · V1 · Soft bass · Sam')

      // Periodic refresh on Reviewer 1 picks up the superseding decision automatically.
      const superseded = reviewerOne.getByRole('alert', { name: 'Decision superseded' })
      await expect(superseded).toBeVisible({ timeout: 10000 })
      await expect(superseded).toContainText('Your decision was superseded')
      await expect(superseded).toContainText('Sam submitted Changes requested for V1 · Soft bass')
      await expect(superseded).toContainText('replacing your Approved on V2 · Full mix')
      await expect(superseded).toContainText('Note: Needs warmer intro')
      await expect(reviewerOne.locator('.cr-verdict')).toContainText('Changes requested · V1 · Soft bass · Sam')
      await expect(reviewerOne.getByLabel('Comment')).toHaveValue('Unsent draft comment')
      await expect(reviewerOne.getByLabel('Decision note (optional)')).toHaveValue('Unsent follow-up note')
      await expect(seek).toHaveValue('3')

      // Inspect superseded notice screenshots on desktop & phone, light & dark.
      await reviewerOne.setViewportSize({ width: 1440, height: 960 })
      await reviewerOne.screenshot({ path: info.outputPath('superseded-1440-light.png'), fullPage: true })
      await reviewerOne.getByRole('button', { name: 'Toggle color theme', exact: true }).click()
      await reviewerOne.screenshot({ path: info.outputPath('superseded-1440-dark.png'), fullPage: true })
      await reviewerOne.setViewportSize({ width: 390, height: 844 })
      expect(await reviewerOne.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
      await reviewerOne.screenshot({ path: info.outputPath('superseded-390-dark.png'), fullPage: true })
      await reviewerOne.setViewportSize({ width: 320, height: 740 })
      expect(await reviewerOne.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
      await reviewerOne.getByRole('button', { name: 'Toggle color theme', exact: true }).click()
      await reviewerOne.setViewportSize({ width: 1440, height: 960 })

      // View decision history action expands history.
      await superseded.getByRole('button', { name: 'View decision history', exact: true }).click()
      await expect(reviewerOne.locator('details').filter({ hasText: 'Decision history' })).toHaveAttribute('open', '')

      // Dismiss persists across subsequent refreshes.
      await superseded.getByRole('button', { name: 'Dismiss', exact: true }).click()
      await expect(superseded).toHaveCount(0)
      await reviewerOne.getByRole('button', { name: 'Refresh', exact: true }).click()
      await expect(superseded).toHaveCount(0)

      // Comments tab reflects resolved comment and new comment from Reviewer 2.
      await reviewerOne.getByRole('button', { name: /^Comments/ }).click()
      await expect(reviewerOne.getByText('Please soften the snare', { exact: true })).toBeVisible()
      await expect(reviewerOne.getByRole('button', { name: 'Reopen', exact: true })).toBeVisible()

      // Hidden tab does not trigger periodic polls; returning refreshes immediately.
      const getsBeforeHidden = clientGetCount
      await reviewerOne.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await reviewerOne.waitForTimeout(5600)
      expect(clientGetCount).toBe(getsBeforeHidden)

      await reviewerOne.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await expect.poll(() => clientGetCount).toBeGreaterThan(getsBeforeHidden)

      // Transient refresh error preserves loaded review, drafts, and playback position, then recovers.
      failFirstGet = true
      await reviewerOne.getByRole('button', { name: 'Refresh', exact: true }).click()
      const staleAlert = reviewerOne.getByRole('status', { name: 'Refresh status' })
      await expect(staleAlert).toContainText('Could not refresh review.')
      await expect(staleAlert).toContainText('Showing last update from')
      await expect(reviewerOne.locator('.cr-sync-status')).toHaveAttribute('data-stale', 'true')
      await expect(reviewerOne.getByLabel('Comment')).toHaveValue('Unsent draft comment')
      await expect(seek).toHaveValue('3')
      await reviewerOne.screenshot({ path: info.outputPath('refresh-error-1440.png'), fullPage: true })

      failFirstGet = false
      await staleAlert.getByRole('button', { name: 'Retry', exact: true }).click()
      await expect(staleAlert).toHaveCount(0)
      await expect(reviewerOne.locator('.cr-sync-status')).toHaveAttribute('data-stale', 'false')

      // Check existing delivery recheck still catches mismatch and locks downloads even before the next poll.
      await reviewerOne.evaluate(() => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await reviewerTwo.getByRole('button', { name: 'Approve', exact: true }).click()
      await expect(reviewerTwo.locator('.cr-verdict')).toContainText('Approved · V1 · Soft bass · Sam')
      await reviewerOne.getByRole('button', { name: 'Delivery', exact: true }).click()
      await reviewerOne.getByRole('button', { name: 'Download listening WAV', exact: true }).click()
      await expect(reviewerOne.getByRole('alert', { name: 'Approval and delivery mismatch' })).toBeVisible()
      await expect(reviewerOne.getByRole('button', { name: 'Download listening WAV', exact: true })).toBeDisabled()
      await expect(reviewerOne.getByRole('alert').filter({ hasText: 'does not match this licensed delivery' })).toBeVisible()

      // A new comment and its timeline marker must reveal the correct page.
      for (let n = 1; n <= 11; n++) {
        const body = 'Bass mix note ' + n
        await reviewerTwo.getByLabel('Comment').fill(body)
        await reviewerTwo.getByRole('button', { name: /^Post at / }).click()
        await expect(reviewerTwo.locator('.cr-comment').getByText(body, { exact: true })).toBeVisible()
      }
      await reviewerTwo.locator('.cr-marker').first().press('Enter')
      await expect(reviewerTwo.locator('.cr-comment').getByText('Bass mix note 1', { exact: true })).toBeVisible()
    } finally {
      await reviewerOne.close()
      await reviewerTwo.close()
    }
  })
})
