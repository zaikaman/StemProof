import { build } from 'vite'
import { resolve, sep } from 'node:path'
import { readFileSync } from 'node:fs'
import { test, expect } from './offline'
import { dashboardCatalog } from '../setup/dashboard'

test('Studio auditions previews and only signs the exact historical edition after all originals verify', async ({ page }, info) => {
  test.setTimeout(90000)
  const outDir = info.outputPath('replay')
  await build({
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    configFile: 'apps/studio/vite.config.ts', logLevel: 'error',
    build: { outDir, lib: { entry: 'apps/studio/test/delivery-replay.jsx', formats: ['es'], fileName: () => 'entry.js' } },
  })
  const { app, files, db } = await dashboardCatalog()
  const previews = new Set<string>(), originals = new Set<string>()
  let corrupt = true
  try {
    await page.route('http://localhost/**', async route => {
      const req = route.request(), url = new URL(req.url()), path = url.pathname
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<body><script type="module" src="/entry.js"></script>' })
      if (path === '/api/v2/orders') return route.fulfill({ json: await req.postDataJSON() })
      if (path.startsWith('/api/')) {
        const id = path.split('/')[4]!
        if (path.endsWith('/preview')) previews.add(id)
        // Replay the authorized response only. Service tests enforce SEP-53 against disposable keys.
        if (path.endsWith('/original')) {
          expect(previews.size).toBe(3)
          expect(url.searchParams.get('signature')).toMatch(/^[0-9a-f]{128}$/)
          originals.add(id)
          const key = (corrupt ? 'previews/' : 'catalog/') + id + '.wav'
          return route.fulfill({ contentType: 'audio/wav', body: Buffer.from(files.get(key)!) })
        }
        const response = await app.request(req.url(), { method: req.method(), body: req.postData() })
        return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
      }
      const root = /^\/(fixtures|generated)\//.test(path) ? resolve('.') : outDir
      const file = resolve(root, path.slice(1))
      if (!file.startsWith(root + sep)) return route.abort()
      return route.fulfill({ path: file })
    })
    page.on('pageerror', error => console.error(error))
    await page.goto('http://localhost/')
    await expect(page.getByRole('alert')).toContainText('fingerprint')
    await expect(page.getByText('Sign & download licensed WAV')).toHaveCount(0)
    corrupt = false
    originals.clear()
    await page.getByText('Retry verification').click()
    await expect(page.getByText('Verified Lossless Master')).toBeVisible()
    expect(originals).toEqual(previews)
    const download = page.waitForEvent('download')
    await page.getByText('Sign & download licensed WAV').click()
    expect(readFileSync(await (await download).path()).equals(readFileSync('fixtures/masters/a.wav'))).toBe(true)
  } finally { await db.close() }
})
