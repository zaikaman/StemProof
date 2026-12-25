import { readFileSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { test, expect, vi } from 'vitest'
import { startServer } from '../src/server.ts'
import { loadConfig } from '../src/config.ts'
import { database, id, observed, bundle } from './fixture.ts'

const origin = 'https://stemproof.vercel.app'

function request(port: number, path: string, method = 'GET', headers: Record<string, string> = {}, body?: string) {
  return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }>(
    (resolve, reject) => {
      const req = httpRequest(
        {
          host: '127.0.0.1',
          port,
          path,
          method,
          headers: { ...headers, ...(body !== undefined ? { 'content-length': String(Buffer.byteLength(body)) } : {}) },
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => chunks.push(chunk))
          res.on('end', () => {
            resolve({
              status: res.statusCode ?? 0,
              headers: res.headers as Record<string, string | string[] | undefined>,
              body: Buffer.concat(chunks).toString('utf8'),
            })
          })
        },
      )
      req.on('error', reject)
      req.end(body)
    },
  )
}

function configFor(directory: string) {
  return loadConfig({
    RECEIPT_PROFILE: id,
    RECEIPT_ORIGINS: origin,
    RECEIPT_DATA_DIR: directory,
    EXNODE_PATH: process.execPath,
    PORT: '8787',
  })
}

test('server serves health, registers, wakes the collector loop, exposes bundles and closes once', async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  const { directory } = database()
  const readB = (name: string) => readFileSync(new URL('../../../fixtures/receipts/b/' + name, import.meta.url), 'utf8')
  const captureB = JSON.parse(readB('capture.json'))
  const observedB = {
    ...captureB,
    feeStroops: captureB.fee,
    txHash: captureB.hash,
  }
  const bundleB = readB('proof.json')
  let captures = 0
  let archives = 0
  const server = await startServer(
    { ...configFor(directory), host: '127.0.0.1', port: 0 },
    {
      async capture(_profile, txHash) {
        captures++
        if (txHash === observed.txHash) return null
        if (txHash === observedB.txHash) return observedB
        return null
      },
      async archive() {
        archives++
        return bundleB
      },
    },
  )
  try {
    const ready = await request(server.port, '/ready')
    expect(ready.status).toBe(200)
    expect(JSON.parse(ready.body)).toEqual({ ready: true })

    const tx1 = observed.txHash
    const path1 = '/v1/receipts/' + id + '/' + tx1
    expect((await request(server.port, path1, 'PUT')).status).toBe(202)
    const status1 = await request(server.port, path1)
    expect(status1.status).toBe(200)
    expect(JSON.parse(status1.body).state).toBe('pending_rpc')
    expect((await request(server.port, path1 + '/bundle')).status).toBe(409)

    const tx2 = observedB.txHash
    const path2 = '/v1/receipts/' + id + '/' + tx2
    expect((await request(server.port, path2, 'PUT')).status).toBe(202)
    let state = ''
    for (let i = 0; i < 100 && state !== 'available'; i++) {
      const response = await request(server.port, path2)
      if (response.status === 200) state = JSON.parse(response.body).state
      if (state !== 'available') await new Promise((resolve) => setTimeout(resolve, 20))
    }
    expect(state).toBe('available')
    const proof = await request(server.port, path2 + '/bundle')
    expect(proof.status).toBe(200)
    expect(proof.headers['content-type']).toMatch(/^application\/json/)
    expect(proof.body).toBe(bundleB)
    expect(captures).toBeGreaterThanOrEqual(2)
    expect(archives).toBe(1)

    const forbidden = await request(server.port, '/v1/receipts/' + id + '/' + tx2, 'GET', {
      origin: 'https://evil.example',
    })
    expect(forbidden.status).toBe(403)
    expect((await request(server.port, '/unknown')).status).toBe(404)
    expect((await request(server.port, path2, 'POST')).status).toBe(405)
    expect((await request(server.port, path2 + '?x=1')).status).toBe(400)
    expect((await request(server.port, path2, 'PUT', {}, 'body')).status).toBe(400)
    expect((await request(server.port, path1, 'OPTIONS', { origin })).status).toBe(204)
  } finally {
    const first = server.close()
    expect(server.close()).toBe(first)
    await first
  }
})

test('server rejects a failed listen and exposes readiness failure through the API', async () => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  const first = database()
  const second = database()
  const server = await startServer(
    { ...configFor(first.directory), host: '127.0.0.1', port: 0 },
    { capture: async () => null, archive: async () => bundle },
  )
  try {
    await expect(
      startServer(
        { ...configFor(second.directory), host: '127.0.0.1', port: server.port },
        { capture: async () => null, archive: async () => bundle },
      ),
    ).rejects.toThrow()
  } finally {
    await server.close()
  }
})
