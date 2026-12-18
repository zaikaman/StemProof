import { resolve, sep, extname } from 'node:path'
import { existsSync } from 'node:fs'
import type { Page } from '@playwright/test'
import type { dashboardCatalog } from './dashboard'

export async function workspaceHost(page: Page, app: Awaited<ReturnType<typeof dashboardCatalog>>['app']) {
  const root = resolve('dist/product/studio')
  await page.route('http://localhost/**', async route => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path.startsWith('/api/')) {
      const headers = new Headers(req.headers())
      headers.delete('accept-encoding')
      const response = await app.request(req.url(), {
        method: req.method(), headers, body: req.postDataBuffer() ? new Uint8Array(req.postDataBuffer()!) : null,
      })
      return route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer()) })
    }
    const file = resolve(root, path.slice(1) || 'index.html')
    if (!file.startsWith(root + sep) || !existsSync(file)) return route.fulfill({ status: 404 })
    return route.fulfill({ path: file, ...(extname(file) === '.wasm' ? { contentType: 'application/wasm' } : {}) })
  })
}
