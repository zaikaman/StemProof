import { build } from 'vite'
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { dirname, join, resolve, sep } from 'node:path'
import type { Page, TestInfo } from '@playwright/test'
import { expect } from '@playwright/test'
import { dashboardCatalog, studioCatalog } from './dashboard'

const replayBundles = new Map<string, Promise<string>>()

function isReplayReady(dir: string) {
  return existsSync(join(dir, 'entry.js')) && existsSync(join(dir, 'replay.css'))
}

async function ensureReplayBundle(cov: boolean): Promise<string> {
  const key = cov ? 'cov' : 'prod'
  let pending = replayBundles.get(key)
  if (!pending) {
    pending = (async () => {
      const dir = resolve('target/delivery-replay-cache', key)
      if (isReplayReady(dir)) return dir
      mkdirSync(dirname(dir), { recursive: true })
      const tmpDir = `${dir}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`
      try {
        await build({
          define: { 'process.env.NODE_ENV': JSON.stringify('production') },
          configFile: 'apps/studio/vite.config.ts', logLevel: 'error',
          build: {
            outDir: tmpDir,
            lib: { entry: 'apps/studio/test/delivery-replay.jsx', formats: ['es'], cssFileName: 'replay', fileName: () => 'entry.js' },
            ...(cov ? { sourcemap: 'inline' as const, minify: false } : {}),
          },
        })
        if (isReplayReady(dir)) return dir
        try {
          renameSync(tmpDir, dir)
        } catch {
          if (!isReplayReady(dir)) throw Error(`Failed to publish delivery replay bundle at ${dir}`)
        }
        return dir
      } finally {
        if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true })
      }
    })()
    pending.catch(() => { replayBundles.delete(key) })
    replayBundles.set(key, pending)
  }
  return pending
}

export async function withDeliveryReplay(page: Page, _info: TestInfo, run: (state: Pick<Awaited<ReturnType<typeof dashboardCatalog>>, 'app' | 'sql'> & { previews: Set<string>; originals: Set<string>; allowOriginals: () => void }) => Promise<void>) {
  const cov = Boolean(process.env.STEMPROOF_COVERAGE || process.env.STEMPROOF_BROWSER_COVERAGE)
  const [outDir, { app, files, db, sql }] = await Promise.all([
    ensureReplayBundle(cov),
    studioCatalog(true),
  ])
  const previews = new Set<string>(), originals = new Set<string>()
  let corrupt = true
  try {
    await page.route('http://localhost/**', async route => {
      const req = route.request(), url = new URL(req.url()), path = url.pathname
      if (path === '/') return route.fulfill({ contentType: 'text/html', body: '<link rel="stylesheet" href="/replay.css"><body><script type="module" src="/entry.js"></script>' })
      if (path === '/api/v2/orders' && req.method() === 'POST') return route.fulfill({ json: await req.postDataJSON() })
      if (path.startsWith('/api/')) {
        const id = path.split('/').at(-2)!
        if (path.endsWith('/preview')) previews.add(id)
        // Replay the authorized response only. Service tests enforce SEP-53 against disposable keys.
        if (path.endsWith('/original')) {
          // Every requested original must follow an audition preview of that same
          // recording. Other catalog previews may load alongside the licensed ones.
          expect(previews.has(id)).toBe(true)
          expect(previews.size).toBeGreaterThanOrEqual(3)
          const payload = req.method() === 'POST' ? req.postDataJSON() : null
          expect(payload?.signature).toMatch(/^[0-9a-f]{128}$/)
          originals.add(id)
          const key = (corrupt ? 'previews/' : 'catalog/') + id + '.wav'
          return route.fulfill({ contentType: 'audio/wav', body: Buffer.from(files.get(key)!) })
        }
        const response = await app.request(req.url(), { method: req.method(), headers: req.headers(), body: req.postDataBuffer() ? new Uint8Array(req.postDataBuffer()!) : null })
        return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
      }
      const root = /^\/(fixtures|generated)\//.test(path) ? resolve('.') : outDir
      const file = resolve(root, path.slice(1))
      if (!file.startsWith(root + sep)) return route.abort()
      return route.fulfill({ path: file })
    })
    page.on('pageerror', error => console.error(error))
    await run({ app, sql, previews, originals, allowOriginals: () => { corrupt = false } })
  } finally { await db.close() }
}
