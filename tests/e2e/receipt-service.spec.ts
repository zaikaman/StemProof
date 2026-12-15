import { checkoutFixture } from './checkout/fixture'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { test, expect } from './offline'

test('one durable registration survives missing RPC data and interrupted assembly', async ({}, info) => {
  test.setTimeout(60_000)
  const directory = info.outputPath('collector')
  mkdirSync(directory, { recursive: true })
  const { hash, ledger } = JSON.parse(readFileSync('fixtures/receipts/a/capture.json', 'utf8'))
  const proof = JSON.parse(readFileSync('fixtures/receipts/a/proof.json', 'utf8'))
  const calls: string[] = []
  for (const stage of ['invisible', 'checkpoint', 'published']) {
    const child = fork('tests/e2e/collector-child.mjs', [directory, stage], { execArgv: [] })
    const exit = once(child, 'exit')
    // A due assembly may resume before the listener reports its port.
    const started = new Promise<number>(resolve => child.on('message', value => {
      if (typeof value === 'number') resolve(value)
      else if (typeof value === 'string') calls.push(value)
    }))
    try {
      const port = await Promise.race([started, exit.then(() => 0)])
      expect(port).toBeGreaterThan(0)
      const base = 'http://127.0.0.1:' + port
      const job = base + '/v1/receipts/testnet-p30-20261215/' + hash
      const state = async () => (await (await fetch(job)).json()).state
      expect((await fetch(base + '/ready')).ok).toBe(true)
      if (stage === 'invisible') {
        const put = () => fetch(job, { method: 'PUT' })
        for (const response of await Promise.all([put(), put()])) {
          expect(response.status).toBe(202)
          expect(await response.json()).toMatchObject({ state: 'pending_rpc', ledger: null, txHash: hash })
        }
        await expect.poll(() => calls).toContain('lookup')
      } else if (stage === 'checkpoint') {
        await expect.poll(state, { timeout: 15_000 }).toBe('assembling')
        expect((await fetch(job + '/bundle')).status).toBe(409)
      } else {
        await expect.poll(state, { timeout: 15_000 }).toBe('available')
        expect(await (await fetch(job + '/bundle')).json()).toEqual(proof)
      }
    } finally {
      if (child.connected) child.send('close')
      const timer = setTimeout(() => child.kill(), 5_000)
      const [code] = await exit
      clearTimeout(timer)
      expect(code).toBe(0)
    }
    const db = new DatabaseSync(join(directory, 'receipts.sqlite'), { readOnly: true })
    try {
      expect(db.prepare('SELECT txHash, ledger, bundle IS NOT NULL AS published FROM jobs').all())
        .toEqual([{ txHash: hash, ledger: stage === 'invisible' ? null : ledger, published: Number(stage === 'published') }])
    } finally {
      db.close()
    }
  }
  expect(calls).toEqual(['lookup', 'lookup', 'assemble', 'assemble'])
})

test('only the original checkout and authenticated ledger pass browser replay', async ({page,context}, info) => {
  const fixture = await checkoutFixture(context, info)
  try {
    await fixture.open(page)
    const {hash,ledger} = JSON.parse(readFileSync('fixtures/receipts/a/capture.json','utf8'))
    expect(await page.evaluate(() => window.checkout.replay())).toMatchObject({txHash:hash,ledger})
    for (const field of ['contract','asset','payer','amount','destination','order','policy','ledger']) {
      await expect(page.evaluate(change => window.checkout.replay(change),field), field)
        .rejects.toThrow(/Receipt verification failed/)
    }
    expect(fixture.sends()).toBe(0)
  } finally { fixture.close() }
})
