import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { createServer } from 'vite'
import { chromium, expect } from '@playwright/test'
import { Keypair } from '@stellar/stellar-sdk'
import { TESTNET } from '../../../packages/stellar/src/deployment.ts'
import { settle } from './settle.live.mjs'

export async function rehearse(base, origin) {
  const run = process.env.STEMPROOF_PILOT_DIR || crypto.randomUUID()
  assert.match(run, /^[a-zA-Z0-9-]{1,48}$/)
  console.log('Testnet marketplace run', run)
  process.env.WORKSPACE_API_ORIGIN = base
  const vite = await createServer({
    root: resolve('apps/verifier'), envFile: false, logLevel: 'error',
    server: { host: '127.0.0.1', port: Number(new URL(origin).port), strictPort: true, watch: null, hmr: false },
  })
  let context
  try {
    await vite.listen()
    context = await chromium.launchPersistentContext(resolve('.local', TESTNET.epoch, 'live-' + run, 'browser'))
    const page = await context.newPage()
    page.on('pageerror', e => console.error(e.message))
    await page.goto(origin + '/#marketplace')
    const button = name => page.getByRole('button', { name, exact: true })
    await button('Testnet wallet').or(button('Disconnect')).first().waitFor()
    if (await button('Testnet wallet').isVisible()) await button('Testnet wallet').click()
    await button('Disconnect').waitFor({ timeout: 60000 })
    // Keep the non-extractable key in Chromium. Use the same wallet adapter as the UI.
    const wallet = await page.evaluateHandle(async path => {
      const { connectSessionWallet } = await import(path)
      return connectSessionWallet(() => {}, { autoFund: false })
    }, '/@fs/' + resolve('packages/stellar/src/sessionWallet.ts').replaceAll('\\', '/'))
    const publicKey = await wallet.evaluate(w => w.account)
    assert(await wallet.evaluate(w => w.funded()), 'Session wallet needs Testnet funding')
    const payer = {
      publicKey: () => publicKey,
      rawPublicKey: () => Keypair.fromPublicKey(publicKey).rawPublicKey(),
      signMessage: async bytes => Buffer.from(await wallet.evaluate((w, text) => w.signMessage(text), bytes.toString()), 'hex'),
    }
    await settle(base, origin, run, {
      payer,
      approve: (action, digest) => wallet.evaluate((w, args) => w.signApproval(...args), [action, digest]),
      sign: envelope => wallet.evaluate((w, xdr) => w.sign(xdr), envelope),
      async discover(stems, rows) {
        const page = await context.newPage()
        await page.goto(origin + '/#marketplace')
        const button = name => page.getByRole('button', { name, exact: true })
        await expect(page.getByRole('heading', { name: stems[0].title })).toBeVisible()
        await button('Bass').click()
        await page.getByLabel('Gain', { exact: true }).check()
        await button('Play ' + stems[1].title).click()
        await button('Pause ' + stems[1].title).click()
        await expect(page.getByRole('heading', { name: stems[0].title })).toHaveCount(0)
        await page.getByRole('link', { name: 'Studio', exact: true }).first().click()
        const part = name => page.getByRole('combobox', { name, exact: true })
        const ready = () => expect(button('Play mix')).toBeEnabled({ timeout: 15000 })
        await ready()
        await part('Drums').selectOption(stems[0].id)
        await ready()
        const locked = rows.find(s => s.grant.slot === 1 && (s.grant.allowedFlags & 16) === 0)
        await part('Bass').selectOption(locked.id)
        await ready()
        await page.getByLabel('Bass volume percent').press('ArrowRight')
        const conflict = page.getByRole('alert', { name: 'License permission conflict' })
        await conflict.getByRole('button', { name: 'Swap to ' + stems[1].title }).click()
        await ready()
        await expect(conflict).toBeHidden()
        for (const [i, name] of ['Drums', 'Bass', 'Keys'].entries()) await expect(part(name)).toHaveValue(stems[i].id)
        console.log('Verified filtered preview and compatibility swap')
      },
    })
  } finally {
    await context?.close()
    await vite.close()
  }
}
