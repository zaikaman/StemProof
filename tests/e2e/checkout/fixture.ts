import type { BrowserContext, Page, TestInfo } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'
import { createApi } from '../../../apps/receipt-service/src/api.ts'
import { Store } from '../../../apps/receipt-service/src/store.ts'

const root = resolve('tests/e2e/checkout')
const epoch = 'testnet-p30-20261215'

/** Bundle only for this test. Keep the real validators and replace external I/O. */
export async function checkoutFixture(context: BrowserContext, info: TestInfo) {
  const outDir = info.outputPath('harness')
  await build({
    root, configFile: false, envDir: false, publicDir: false, base: './', logLevel: 'error',
    resolve: { alias: {
      '@stemproof/stellar': resolve(root, 'transport.ts'),
      '@stemproof/generated': resolve('generated'),
    } },
    build: { outDir, target: 'es2023', minify: false },
  })
  const directory = info.outputPath('state')
  await mkdir(directory)
  const canary = crypto.randomUUID()
  let clean = true
  let sends = 0
  let requests = 0
  let logs = 0
  let hash = ''
  const store = new Store(directory)
  const app = createApi(store, epoch, ['https://studio.example'], {
    log: line => { logs++; if (line.includes(canary)) clean = false },
  })
  await context.exposeFunction('collector', async (url: string, method: string) => {
    requests++
    const next = new URL(url).pathname.split('/').at(-1)!
    if (!hash) hash = next
    if (!/^[a-f0-9]{64}$/.test(hash) || url !== 'http://127.0.0.1:8787/v1/receipts/' + epoch + '/' + hash ||
      !['PUT','GET'].includes(method) || url.includes(canary)) {
      clean = false
      throw Error('Unexpected collector request')
    }
    const response = await app.request(url, { method })
    return { status: response.status, body: await response.text() }
  })
  await context.exposeFunction('sent', () => ++sends)
  return {
    async open(page: Page) {
      page.on('request', req => { if (req.url().includes(canary)) clean = false })
      page.on('framenavigated', frame => { if (frame.url().includes(canary)) clean = false })
      page.on('console', message => { if (message.text().includes(canary)) clean = false })
      page.on('pageerror', () => { clean = false })
      await page.goto(pathToFileURL(resolve(outDir, 'index.html')).href)
      await page.locator('input').setInputFiles([
        'generated/stemproof_bg.wasm', 'fixtures/trust/policy.json', 'fixtures/trust/validators.toml',
        'fixtures/receipts/a/capture.json', 'fixtures/receipts/a/proof.json', 'fixtures/masters/a.wav',
        'fixtures/briefs/a.json', 'fixtures/audio/drums.wav', 'fixtures/audio/bass.wav', 'fixtures/audio/keys.wav',
      ])
      await page.evaluate(value => window.checkout.init(value), canary)
    },
    job() {
      const reopened = new Store(directory)
      try { return reopened.get(epoch, hash)?.state } finally { reopened.close() }
    },
    sends: () => sends,
    requests: () => requests,
    publicClean: () => clean && logs > 0,
    close: () => store.close(),
  }
}
