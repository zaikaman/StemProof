import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { chromium, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { reviewStudioCheckout } from '../../../tests/setup/studioCheckout.ts'
import { ARRANGEMENT } from '../../../packages/stellar/src/deployment.ts'

export async function rehearse(base, origin) {
  const editions = process.env.STEMPROOF_LIVE_EDITIONS === 'yes'
  const run = process.env.STEMPROOF_PILOT_DIR || crypto.randomUUID()
  assert.match(run, /^[a-zA-Z0-9-]{1,48}$/)
  const dir = resolve('.local', ARRANGEMENT.epoch, 'live-' + run)
  const marker = resolve(dir, 'checkout-started')
  const resume = !!process.env.STEMPROOF_PILOT_DIR
  if (resume) assert(existsSync(marker), 'No Studio checkout to resume. Never retry a payment under a new name.')
  mkdirSync(dir, { recursive: true })
  console.log('Testnet Studio run', run)
  process.env.WORKSPACE_API_ORIGIN = base
  const vite = await createServer({
    root: resolve('apps/verifier'), envFile: false, logLevel: 'error',
    server: { host: '127.0.0.1', port: Number(new URL(origin).port), strictPort: true, watch: null, hmr: false },
  })
  let context
  try {
    await vite.listen()
    context = await chromium.launchPersistentContext(resolve(dir, 'browser'))
    const page = await context.newPage()
    page.on('pageerror', e => console.error(e.message))
    if (resume) {
      // The rehearsal server starts with an empty account store on every invocation.
      // Detach its obsolete revision pointer without clearing keys, orders or drafts.
      await page.goto(origin + '/#home')
      await page.evaluate(owner => localStorage.removeItem('stemproof-account-' + owner), readFileSync(marker, 'utf8'))
    }
    await page.goto(origin + '/#studio')
    const button = name => page.getByRole('button', { name, exact: true })
    await button('Testnet wallet').or(button('Disconnect')).first().waitFor()
    if (await button('Testnet wallet').isVisible()) await button('Testnet wallet').click()
    await button('Disconnect').waitFor({ timeout: 60000 })
    // Keep the non-extractable key in Chromium. Use the same wallet adapter as the UI.
    const wallet = await page.evaluateHandle(async path => {
      const { connectSessionWallet } = await import(path)
      return connectSessionWallet(() => {}, { autoFund: false })
    }, '/@fs/' + resolve('packages/stellar/src/sessionWallet.ts').replaceAll('\\', '/'))
    if (!resume) {
      assert(await wallet.evaluate(w => w.funded()), 'Session wallet needs Testnet funding')
      const pay = await reviewStudioCheckout(page, editions ? 3 : 1)
      // Write before clicking. A crash must never turn a resume into a second purchase.
      writeFileSync(marker, await wallet.evaluate(w => w.account), { flag: 'wx' })
      await pay.click()
      console.log('Checkout submitted to Studio')
    } else {
      assert.equal(await wallet.evaluate(w => w.account), readFileSync(marker, 'utf8'), 'Reconnect the original wallet')
      // The disposable database allocates new UUIDs. Match only the exact signed grants.
      const txHash = await wallet.evaluate(async (w, path) => {
        const { db } = await import(path)
        const rows = await db.orders.where('account').equals(w.account).toArray()
        if (rows.length !== 1 || rows[0].state === 'failed') throw Error('No unique recoverable payment. Check the original browser.')
        const [order] = rows
        const response = await fetch('/api/v3/stems?checkout=1')
        if (!response.ok) throw Error('Catalog unavailable')
        const catalog = await response.json()
        const ids = order.order.purchase.items.map(item => {
          const listing = catalog.find(row => row.grantSignature === item.grantSignature)
          if (!listing) throw Error('Original signed recording unavailable')
          return listing.id
        })
        await db.orders.update(order.txHash, { ids, state: 'pending' })
        return order.txHash
      }, '/@fs/' + resolve('apps/studio/src/catalog/mixRecovery.ts').replaceAll('\\', '/'))
      console.log('Resuming Testnet transaction', txHash)
      await page.reload()
      await page.goto(origin + '/#studio?orders=' + txHash)
      await button('Resume delivery').click()
    }

    const dialog = page.getByRole('region', { name: 'Studio licensing' }).or(page.getByRole('dialog'))
    const verified = dialog.getByText(/Verified offline at ledger/)
    for (let attempt = 0; attempt < 100; attempt++) {
      await verified.or(dialog.getByRole('alert')).first().waitFor({ timeout: 900000 })
      if (await verified.isVisible()) break
      const error = await dialog.getByRole('alert').first().innerText()
      if (!/Waiting for confirmation|evidence is being prepared/i.test(error)) throw Error(error)
      await wait(10000)
      await button('Resume delivery').click()
    }
    await expect(verified).toBeVisible()
    for (const name of ['master.wav', 'master.stpf', 'brief.json', 'policy.json', 'validators.toml']) {
      const file = page.waitForEvent('download')
      await dialog.locator('.ar-files button').filter({ hasText: name }).click()
      await (await file).saveAs(resolve(dir, name))
    }
    const report = JSON.parse(execFileSync(resolve(process.platform === 'win32' ? 'dist/stemproof.exe' : 'dist/stemproof'),
      ['verify', 'master.wav', '--backup', 'master.stpf', '--brief', 'brief.json', '--policy', 'policy.json',
        '--validators', 'validators.toml', '--json'], { cwd: dir, encoding: 'utf8' }))
    assert.equal(report.overall, 'pass')
    console.log('Verified Studio delivery', report.context.txHash, report.context.ledger)
    if (editions) {
      const { rehearseEditions } = await import('./editions.live.mjs')
      await rehearseEditions(page, dir, report)
    }
  } catch (error) {
    const page = context?.pages().at(-1)
    if (page && !page.isClosed()) {
      await page.screenshot({ path: resolve(dir, 'interrupted.png') }).catch(() => {})
      console.error(await page.locator('.license-feedback').allTextContents().catch(() => []))
    }
    throw error
  } finally {
    await context?.close()
    await vite.close()
  }
}
