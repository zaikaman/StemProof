import { chromium, expect } from '@playwright/test'
import { build } from 'vite'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import type { Root, Scope } from '../../packages/ui/src/managedTrust.ts'

// Exercise the real compiled site against the in-process Hono application and
// disposable database. A test session replaces only the external OIDC login.
export async function connectedSetup(
  scope: Scope,
  root: Root,
  cookie: string,
  request: (r: Request) => Promise<Response>,
  automatic = false,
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
    await page.context().addCookies([
      {
        name: '__Host-sp-session',
        value: cookie.split('=')[1]!,
        secure: true,
        httpOnly: true,
        url: 'https://localhost/',
      },
    ])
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
    const base = 'https://localhost/?' + new URLSearchParams(scope)
    const resume = 'https://localhost/?resume=join#team'
    const invitation = '#join/' + crypto.randomUUID().replaceAll('-', '').repeat(2)
    await page.goto(base + '#team')
    await page.evaluate(
      (hash) =>
        sessionStorage.setItem(
          'sp-join',
          JSON.stringify({
            hash,
            until: Date.now() + 60000,
          }),
        ),
      invitation,
    )
    await page.goto(resume)
    await expect(page.getByRole('button', { name: 'Accept invitation' })).toBeVisible()
    expect(new URL(page.url()).hash).toEqual(invitation)
    expect(await page.evaluate(() => sessionStorage.getItem('sp-join'))).toBeNull()
    await page.goto(base + '#team')
    await page.getByText('Profile and setup progress').click()
    await page.getByLabel('Professional name').fill('Session player')
    await page.getByLabel('My next step').selectOption('wallet')
    await page.getByRole('button', { name: 'Save profile' }).click()
    await expect(page.getByText('Profile saved.')).toBeVisible()
    await page.reload()
    await page.getByText('Profile and setup progress').click()
    await expect(page.getByLabel('Professional name')).toHaveValue('Session player')
    await expect(page.getByLabel('My next step')).toHaveValue('wallet')
    await page.goto(base + '#invited')
    await expect(page.getByText('Locked', { exact: true })).toBeVisible()
    await expect(page.getByText('Download public details')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Connect Varial' })).toBeVisible()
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
    if (automatic) {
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
    }
    await page.screenshot({ path: 'target/trust-review.png' })
    await page.context().clearCookies()
    await page.goto(base + '#workspace')
    await expect(page.getByText(/Review required/).first()).toBeVisible()
    await page.getByText('Use independent review files').click()
    await expect(page.getByRole('button', { name: 'Check trust files' })).toBeVisible()
  } finally {
    if (previous === undefined) delete process.env.VITE_STEMPROOF_ROOTS
    else process.env.VITE_STEMPROOF_ROOTS = previous
    await browser.close()
    await rm(outDir, { recursive: true, force: true })
  }
}
