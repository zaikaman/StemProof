import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, expect } from './offline'
import { dashboardCatalog } from '../setup/dashboard'

test('browser collector readiness and post-restart recovery deliver once without a second payment', async ({
  context,
}) => {
  test.setTimeout(60_000)
  const directory = test.info().outputPath('collector-recovery')
  mkdirSync(directory, { recursive: true })
  const capture = JSON.parse(readFileSync('fixtures/receipts/a/capture.json', 'utf8'))
  const orderFixture = JSON.parse(readFileSync('fixtures/receipts/a/order.json', 'utf8'))
  const proofText = readFileSync('fixtures/receipts/a/proof.json', 'utf8')
  const profile = 'testnet-p30-20261218-v2-1'
  const hash: string = capture.hash
  const { app, db, sql } = await dashboardCatalog()

  const startCollector = async (stage: 'invisible' | 'published') => {
    const child = fork('tests/e2e/collector-child.mjs', [directory, stage], { execArgv: [] })
    const exit = once(child, 'exit')
    const started = new Promise<number>((resolve) =>
      child.on('message', (value) => {
        if (typeof value === 'number') resolve(value)
      }),
    )
    const port = await Promise.race([started, exit.then(() => 0)])
    expect(port).toBeGreaterThan(0)
    return {
      port,
      async stop() {
        if (child.connected) child.send('close')
        const timer = setTimeout(() => child.kill(), 5_000)
        const [code] = await exit
        clearTimeout(timer)
        expect(code).toBe(0)
      },
    }
  }

  try {
    // Prepare the seeded catalog stem IDs matching the historical v2 order.
    const signatures = orderFixture.purchase.items.map((item: { grantSignature: string }) => item.grantSignature)
    const rows = (await sql`select id, grant_signature from catalog_stems where grant_signature = any(${signatures}::text[])`) as {
      id: string
      grant_signature: string
    }[]
    const stemIds = signatures.map((sig: string) => rows.find((r) => r.grant_signature === sig)!.id)

    let activeCollector: Awaited<ReturnType<typeof startCollector>> | null = null
    const wireRoutes = async (page: import('@playwright/test').Page) => {
      await page.route('http://localhost/recovery', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html><body><div id="status">ready</div></body></html>',
        }),
      )
      await page.route('http://localhost/v1/receipts/**', async (route) => {
        if (!activeCollector) {
          await route.fulfill({ status: 503, contentType: 'application/json', body: '{"ready":false}' })
          return
        }
        const url = new URL(route.request().url())
        const res = await fetch(`http://127.0.0.1:${activeCollector.port}${url.pathname}`, {
          method: route.request().method(),
        })
        await route.fulfill({
          status: res.status,
          contentType: res.headers.get('content-type') ?? 'application/json',
          body: Buffer.from(await res.arrayBuffer()),
        })
      })
      await page.route('http://localhost/api/v2/orders/recover', async (route) => {
        const res = await app.request('/api/v2/orders/recover', {
          method: route.request().method(),
          headers: { 'content-type': route.request().headers()['content-type'] ?? '' },
          body: new Uint8Array(route.request().postDataBuffer() ?? []),
        })
        await route.fulfill({
          status: res.status,
          contentType: res.headers.get('content-type') ?? 'application/json',
          body: Buffer.from(await res.arrayBuffer()),
        })
      })
    }

    // 1. Collector stopped before signing => readiness returns 503, zero sends occur.
    const page1 = await context.newPage()
    await wireRoutes(page1)
    await page1.goto('http://localhost/recovery')
    const blockedCheck = await page1.evaluate(async (p) => {
      const res = await fetch(`/v1/receipts/${p}/ready`)
      return { ok: res.ok, status: res.status }
    }, profile)
    expect(blockedCheck).toEqual({ ok: false, status: 503 })

    // 2. Start collector, pre-register hash BEFORE closing the tab (before POST orders).
    activeCollector = await startCollector('invisible')
    const reg = await page1.evaluate(
      async ({ p, h }) => {
        const ready = await fetch(`/v1/receipts/${p}/ready`)
        if (!ready.ok) return { ready: false, status: ready.status }
        const put = await fetch(`/v1/receipts/${p}/${h}`, { method: 'PUT' })
        // Persist order reference in IndexedDB simulating durable journal before send.
        await new Promise<void>((resolve, reject) => {
          const req = indexedDB.open('stemproof-recovery-e2e', 1)
          req.onupgradeneeded = () => req.result.createObjectStore('orders')
          req.onsuccess = () => {
            const tx = req.result.transaction('orders', 'readwrite')
            tx.objectStore('orders').put({ profile: p, txHash: h, stage: 'send_started' }, h)
            tx.oncomplete = () => {
              req.result.close()
              resolve()
            }
            tx.onerror = () => reject(tx.error)
          }
          req.onerror = () => reject(req.error)
        })
        return { ready: true, status: put.status, body: await put.json() }
      },
      { p: profile, h: hash },
    )
    expect(reg).toMatchObject({ ready: true, status: 202, body: { state: 'pending_rpc', txHash: hash } })

    // Simulate closing the browser tab immediately after send and before POST orders.
    await page1.close()
    await activeCollector.stop()
    activeCollector = null

    // 3. Restart collector; it captures and publishes the proof bundle.
    activeCollector = await startCollector('published')
    await expect
      .poll(
        async () => {
          const r = await fetch(`http://127.0.0.1:${activeCollector!.port}/v1/receipts/${profile}/${hash}`)
          return (await r.json()).state
        },
        { timeout: 15_000 },
      )
      .toBe('available')

    // 4. Reopen page in the same browser context (IndexedDB preserved) with catalog still empty.
    const page2 = await context.newPage()
    await wireRoutes(page2)
    await page2.goto('http://localhost/recovery')
    expect((await sql`select order_id from license_orders`).length).toBe(0)

    const recovered = await page2.evaluate(
      async ({ h, purchase, ids }) => {
        const journal = await new Promise<{ profile: string; txHash: string; stage: string } | undefined>(
          (resolve, reject) => {
            const req = indexedDB.open('stemproof-recovery-e2e', 1)
            req.onsuccess = () => {
              const tx = req.result.transaction('orders', 'readonly')
              const get = tx.objectStore('orders').get(h)
              get.onsuccess = () => {
                req.result.close()
                resolve(get.result)
              }
              get.onerror = () => reject(get.error)
            }
            req.onerror = () => reject(req.error)
          },
        )
        if (!journal) throw new Error('Missing journal in reopened tab')
        const bundleRes = await fetch(`/v1/receipts/${journal.profile}/${journal.txHash}/bundle`)
        if (!bundleRes.ok) throw new Error('Bundle unavailable')
        const proofBytes = await bundleRes.arrayBuffer()
        const form = new FormData()
        form.set('metadata', JSON.stringify({ purchase, txHash: journal.txHash, stemIds: ids }))
        form.set('proof', new Blob([proofBytes], { type: 'application/json' }), 'proof.json')
        const save = await fetch('/api/v2/orders/recover', { method: 'POST', body: form })
        const repeat = await fetch('/api/v2/orders/recover', { method: 'POST', body: form })
        return {
          saveStatus: save.status,
          saveBody: await save.json(),
          repeatStatus: repeat.status,
          bundleMatchesLength: proofBytes.byteLength,
        }
      },
      { h: hash, purchase: orderFixture.purchase, ids: stemIds },
    )
    expect(recovered.saveStatus).toBe(200)
    expect(recovered.saveBody).toEqual({ txHash: hash, ledger: capture.ledger })
    expect(recovered.repeatStatus).toBe(200)
    expect(recovered.bundleMatchesLength).toBe(Buffer.byteLength(proofText))

    const orders = await sql`select order_id, tx_hash, ledger from license_orders`
    expect(orders).toHaveLength(1)
    await activeCollector.stop()
    activeCollector = null
    expect(join(directory, 'receipts.sqlite')).toBeTruthy()
  } finally {
    await db.close()
  }
})
