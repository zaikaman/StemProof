import { chromium, expect } from '@playwright/test'
import { build } from 'vite'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Root, Scope } from '../../packages/ui/src/managedTrust.ts'

// Exercise the real compiled site against the in-process Hono application and
// disposable database with a pre-authenticated wallet session.
export async function connectedSetup(
  scope: Scope,
  root: Root,
  cookie: string,
  request: (r: Request) => Promise<Response>,
) {
  const outDir = await mkdtemp(join(tmpdir(), 'stemproof-site-'))
  const browser = await chromium.launch()
  const previous = process.env.VITE_STEMPROOF_ROOTS
  try {
    process.env.VITE_STEMPROOF_ROOTS = JSON.stringify([root])
    await build({
      root: resolve(import.meta.dirname, '../../apps/verifier'),
      logLevel: 'error',
      build: { outDir },
    })
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 375, height: 812 } })
    await page.route('**/*', async (route) => {
      const r = route.request(),
        url = new URL(r.url())
      if (url.origin !== 'https://localhost') return route.abort()
      if (url.pathname.startsWith('/api/')) {
        const response = await request(
          new Request(url, {
            method: r.method(),
            headers: await r.allHeaders(),
            body: r.postData(),
          }),
        )
        return route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: await response.text(),
        })
      }
      const path = url.pathname === '/' ? 'index.html' : url.pathname.slice(1)
      return route.fulfill({ path: join(outDir, path) })
    })
    await page.goto('https://localhost/#reviewer')
    await expect(page.getByRole('heading', { name: 'Studio settings' })).toBeVisible()
    await expect(page.locator('a[href="#reviewer"], a[href="#settings/keys"]')).toHaveCount(0)
    await page.screenshot({ path: 'target/settings-hosted-mobile.png' })
    await page.goto('https://localhost/#examples')
    await expect(page.getByRole('heading', { name: 'Historical testnet purchases' })).toBeVisible()
    await expect(page.locator('a[href="#reviewer"]')).toHaveCount(0)
    await page.goto('https://localhost/#app')
    await page.getByRole('button', { name: 'Skip tour' }).click()
    const homeHeader = page.locator('header').filter({ has: page.getByRole('button', { name: 'Sign in to Team' }) })
    for (const width of [1536, 375]) {
      await page.setViewportSize({ width, height: 812 })
      await expect(homeHeader).toContainText('Home')
      await expect(homeHeader.getByRole('button', { name: 'Sign in to Team' })).toBeVisible()
      await expect(homeHeader.getByRole('button', { name: /connect (stellar )?wallet/i })).toHaveCount(0)
    }
    await page.getByRole('button', { name: 'Sign in to Team' }).click()
    const accountMenu = page.getByRole('dialog', { name: 'Sign in with Stellar' })
    await expect(accountMenu.getByRole('button', { name: /Freighter/ })).toBeVisible()
    await expect(accountMenu.getByText('Albedo')).toHaveCount(0)
    await expect(accountMenu.getByRole('button', { name: /Connect wallet/ })).toHaveCount(0)
    expect(await accountMenu.evaluate(dialog => dialog.scrollWidth <= dialog.clientWidth)).toBe(true)
    await accountMenu.screenshot({path:'target/wallet-picker-mobile.png'})
    await accountMenu.getByRole('button', {name:'Close'}).click()
    await page.context().addCookies([
      {
        name: '__Host-sp-session',
        value: cookie.split('=')[1]!,
        secure: true,
        httpOnly: true,
        url: 'https://localhost/',
      },
    ])
    const base = 'https://localhost/?' + new URLSearchParams(scope)
    const invitation = '#join/' + crypto.randomUUID().replaceAll('-', '').repeat(2)
    await page.goto('https://localhost/' + invitation)
    await expect(page.getByRole('button', { name: 'Accept invitation' })).toBeVisible()
    expect(new URL(page.url()).hash).toEqual(invitation)
    await page.goto(base + '#team')
    const sections = page.getByRole('navigation', { name: 'Team sections' })
    await expect(sections.getByRole('button', { name: 'Inbox', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Inbox', exact: true })).toBeVisible()
    await expect(page.getByText('0 unread', { exact: true })).toHaveCount(0)
    await page.getByLabel('Filter inbox').selectOption('unread')
    await page.getByRole('button', { name: 'Show all messages' }).click()
    await expect(page.getByLabel('Filter inbox')).toHaveValue('all')
    await expect(page.getByLabel('Filter inbox')).toBeFocused()
    await page.goto(base + '#settings')
    await page.getByRole('link', { name: 'Team account' }).click()
    await expect(sections.getByRole('button', { name: 'Account' })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('heading', { name: 'Account', exact: true })).toBeVisible()
    await page.reload()
    await expect(sections.getByRole('button', { name: 'Account' })).toHaveAttribute('aria-pressed', 'true')
    await sections.getByRole('button', { name: 'People' }).click()
    await expect(page).toHaveURL(/#team\/people$/)
    const roles = page.locator('select[name="role"]')
    await expect(roles).toBeVisible()
    await expect(page.locator('option[value="reviewer"]')).toHaveCount(0)
    const projectOnly = page.getByLabel('Limit access to one project')
    await projectOnly.check()
    await expect(roles.locator('option')).toHaveText(['musician', 'client'])
    await expect(page.locator('option[value="reviewer"]')).toHaveCount(0)
    await page.screenshot({ path: 'target/people-hosted-mobile.png', fullPage: true })
    await page.goBack()
    await expect(sections.getByRole('button', { name: 'Account' })).toHaveAttribute('aria-pressed', 'true')
    await sections.getByRole('button', { name: 'Transfers' }).click()
    await expect(page.getByRole('heading', { name: 'Encrypted transfers' })).toBeVisible()
    await expect(page.locator('.team-key-footer').getByRole('button', {name:'Connect wallet'})).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await page.screenshot({ path: 'target/transfers-mobile.png', fullPage: true })
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.screenshot({ path: 'target/transfers-desktop.png', fullPage: true })
    await page.setViewportSize({ width: 375, height: 812 })
    await expect(page.locator('input[type=password], input[type=file]')).toHaveCount(0)
    await page.goto(base + '#team')
    await expect(sections.getByRole('button', { name: 'Inbox' })).toHaveAttribute('aria-pressed', 'true')
    const add = page.getByRole('button', { name: 'New shared project' })
    await sections.getByRole('button', { name: 'Projects' }).click()
    await add.press('Enter')
    await expect(page.getByLabel('Project code')).toBeFocused()
    await page.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(add).toBeFocused()
    await page.goto(base + '#projects')
    await expect(add).toHaveAttribute('aria-expanded', 'false')
    await add.click()
    const title = crypto.randomUUID().repeat(3).slice(0, 100)
    await page.getByLabel('Project code').fill(title)
    await page.getByRole('button', { name: 'Create shared project' }).click()
    await expect(page.getByText(title, { exact: true })).toBeVisible()
    await expect(add).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByRole('link', { name: 'Manage team', exact: true }).first()).toHaveAttribute(
      'href',
      /#team\/people$/,
    )
    await page.goto(base + '#app')
    const inbox = page.locator('main a[href="#team"]')
    await expect(inbox).toContainText(/inbox/i)
    await expect(inbox).not.toContainText(/0 unread/)
    await inbox.click()
    await sections.getByRole('button', { name: 'Projects' }).click()
    await expect(page.getByText(title, { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
    await sections.getByRole('button', { name: 'Account' }).click()
    await page.getByText('Profile and setup progress').click()
    await page.getByLabel('Professional name').fill('Session player')
    await page.getByLabel('My next step').selectOption('wallet')
    await page.getByRole('button', { name: 'Save profile' }).click()
    await expect(page.getByText('Profile saved.')).toBeVisible()
    await page.reload()
    await sections.getByRole('button', { name: 'Account' }).click()
    await page.getByText('Profile and setup progress').click()
    await expect(page.getByLabel('Professional name')).toHaveValue('Session player')
    await expect(page.getByLabel('My next step')).toHaveValue('wallet')
    await page.goto(base + '#invited')
    await expect(page.locator('input[type=password], input[type=file]')).toHaveCount(0)
    await expect(page.getByText('Download public details')).toHaveCount(0)
    await expect(page.locator('#signing-setup').getByRole('button', { name: 'Connect wallet' })).toBeVisible()
    await page.screenshot({ path: 'target/musician-mobile.png', fullPage: true })
    await page.goto(base + '#workspace')
    await expect(page.getByRole('button', { name: 'New project', exact: true })).toBeVisible({
      timeout: 10000,
    })
    await expect(page.getByText('Confirmed by ' + root.issuer, { exact: false }).first()).toBeVisible()
    await page.screenshot({ path: 'target/trust-mobile.png' })
    await page.getByRole('button', { name: 'New project', exact: true }).click()
    await page.setViewportSize({ width: 1280, height: 850 })
    await page.goto(base + '#verify')
    const save = page.getByRole('button', { name: 'Save signed package' })
    await expect(save).toBeVisible()
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()])
    const packet = JSON.parse(await readFile(await download.path(), 'utf8'))
    expect(packet.payload.project).toEqual(scope.project)
    const [check] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Save Campaign.spcheck' }).click(),
    ])
    const bytes = await readFile(await check.path())
    expect(JSON.parse(bytes.toString()).packet.payload.brief).toBeTruthy()
    await page.goto('https://localhost/#verify')
    await page.getByRole('button', { name: 'Saved campaigns' }).click()
    await page.getByLabel('Saved campaign', { exact: true }).selectOption(scope.project)
    await expect(page.getByRole('button', { name: 'Save Campaign.spcheck' })).toBeVisible()
    await page.reload()
    await page.getByLabel('Open campaign and recordings').setInputFiles({
      name: 'Campaign.spcheck',
      mimeType: 'application/octet-stream',
      buffer: bytes,
    })
    await expect(page.getByRole('button', { name: 'Save Campaign.spcheck' })).toBeVisible()
    const forged = JSON.parse(bytes.toString())
    forged.packet.payload.brief = '{}'
    await page.getByLabel('Open campaign and recordings').setInputFiles({
      name: 'Campaign.spcheck',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from(JSON.stringify(forged)),
    })
    await expect(page.getByText(/could not be authenticated/)).toBeVisible()
    await page.screenshot({ path: 'target/trust-review.png' })
    await page.context().clearCookies()
    await page.goto(base + '#workspace')
    await expect(page.getByText(/Review required/).first()).toBeVisible()
    await page.getByText('Advanced options · Import review files').click()
    await expect(page.getByRole('button', { name: 'Check trust files' })).toBeVisible()
  } finally {
    if (previous === undefined) delete process.env.VITE_STEMPROOF_ROOTS
    else process.env.VITE_STEMPROOF_ROOTS = previous
    await browser.close()
    await rm(outDir, { recursive: true, force: true })
  }
}
