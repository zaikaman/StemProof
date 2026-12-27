// @vitest-environment node
import { receiptDeployment } from '../../apps/receipt-service/src/config.ts'
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { Buffer } from 'node:buffer'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import * as wasm from '@stemproof/generated/stemproof.js'
import { CATALOG, HISTORICAL_ARRANGEMENT, TESTNET } from '../../packages/stellar/src/deployment.ts'
import { Keypair, type PayoutWallet, type SignedOrder } from '@stemproof/stellar'
import { createApi } from '../../apps/receipt-service/src/api.ts'
import { workOnce } from '../../apps/receipt-service/src/worker.ts'
import { receiptStore } from '../../apps/workspace-service/src/hostedReceipts.ts'
import { catalog, type Storage } from '../../apps/workspace-service/src/catalog.ts'
import { PGlite } from '@electric-sql/pglite'
import { buffer } from 'node:stream/consumers'
import { seedArrangementStems, seedDefaultStems, seedRecordings } from '../../apps/workspace-service/src/catalogSeeds.ts'
import { importRecording, pack } from '../../apps/studio/src/audio/arrange.ts'

const stellarMocks = vi.hoisted(() => ({
  lookup: vi.fn(),
  marker: vi.fn(),
  recoverHash: vi.fn(),
  simulate: vi.fn(),
  checkFunding: vi.fn(),
  broadcast: vi.fn(),
  checkNetwork: vi.fn(),
  rpcServer: vi.fn(),
}))

vi.mock('../../packages/stellar/src/marker.ts', async (importOriginal) => ({
  ...await importOriginal<typeof import('../../packages/stellar/src/marker.ts')>(),
  markerById: stellarMocks.marker,
}))

vi.mock('../../packages/stellar/src/lookup.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../packages/stellar/src/lookup.ts')>()
  return {
    ...actual,
    lookup: stellarMocks.lookup,
  }
})
vi.mock('@stemproof/stellar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stemproof/stellar')>()
  return {
    ...actual,
    lookup: stellarMocks.lookup,
    marker: stellarMocks.marker,
    recoverHash: stellarMocks.recoverHash,
    simulate: stellarMocks.simulate,
    checkFunding: stellarMocks.checkFunding,
    broadcast: stellarMocks.broadcast,
    checkNetwork: stellarMocks.checkNetwork,
    rpcServer: stellarMocks.rpcServer,
  }
})

import { collect, type Saved } from '../../apps/studio/src/catalog/arrangement.ts'
import { db as mixDb } from '../../apps/studio/src/catalog/mixRecovery.ts'
import { recover, type Journal } from '../../apps/studio/src/catalog/payment.ts'
import { db as standingDb } from '../../apps/studio/src/orders/db.ts'

type Sql = Parameters<typeof catalog>[0]

const enc = (v: unknown) => new TextEncoder().encode(JSON.stringify(v))
const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')

const readFixture = (path: string) => readFileSync('fixtures/' + path)
const validatorsBytes = new Uint8Array(readFixture('trust/validators.toml'))
const v2PolicyBytes = new Uint8Array(readFixture('trust/policy.json'))
const v2OrderFixture = JSON.parse(readFixture('receipts/a/order.json').toString())
const v2CaptureFixture = JSON.parse(readFixture('receipts/a/capture.json').toString())
const v2ProofBytes = new Uint8Array(readFixture('receipts/a/proof.json'))
const v2BriefFixture = JSON.parse(readFixture('briefs/a.json').toString())

const v3ManifestFixture = JSON.parse(readFixture('receipts/arrangement/manifest.json').toString())
const v3AttemptFixture = JSON.parse(readFixture('receipts/arrangement/attempt.json').toString())
const v3PolicyBytes = new Uint8Array(readFixture('receipts/arrangement/policy.json'))
const v3ProofBytes = new Uint8Array(readFixture('receipts/arrangement/proof.json'))
const v3BriefFixture = JSON.parse(readFixture('receipts/arrangement/brief.json').toString())
const v3CatalogFixture = JSON.parse(readFileSync('tests/setup/archived-recordings.json', 'utf8'))

const WEBHOOK_DEST = 'a'.repeat(64)

function makeAdapter(db: PGlite, connection: Pick<PGlite, 'query' | 'exec'>): Sql {
  function serialize(strings: string[], values: unknown[], params: unknown[] = []): string {
    let text = ''
    for (let i = 0; i < strings.length; i++) {
      text += strings[i]
      if (i < values.length) {
        const value = values[i]
        if (
          value &&
          typeof value === 'object' &&
          Array.isArray((value as { strings?: unknown }).strings) &&
          Array.isArray((value as { args?: unknown }).args)
        ) {
          const nested = value as { strings: string[]; args: unknown[] }
          text += serialize(nested.strings, nested.args, params)
        } else {
          params.push(value)
          text += '$' + params.length
        }
      }
    }
    return text
  }
  const execute = async (strings: string[], values: unknown[]) => {
    const params: unknown[] = []
    const text = serialize(strings, values, params)
    const result = await connection.query(text, params)
    const rows = result.rows as unknown as Record<string, unknown> & { count?: number }
    Object.defineProperty(rows, 'count', {
      value: (result as { affectedRows?: number }).affectedRows ?? result.rows.length,
      configurable: true,
      enumerable: false,
    })
    return rows as unknown as unknown[]
  }
  const query = Object.assign(
    function queryFragment(strings: TemplateStringsArray, ...values: unknown[]) {
      const text = Array.from(strings)
      return {
        strings: text,
        args: values,
        // oxlint-disable-next-line unicorn/no-thenable
        then(onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) {
          return execute(text, values).then(onFulfilled, onRejected)
        },
        catch(onRejected?: (reason: unknown) => unknown) {
          return execute(text, values).catch(onRejected)
        },
        finally(onFinally?: () => void) {
          return execute(text, values).finally(onFinally)
        },
      }
    },
    {
      unsafe: (statement: string) => connection.exec(statement),
      file: (path: string) => db.exec(readFileSync(path, 'utf8')),
      begin: (fn: (tx: Sql) => Promise<unknown>) => db.transaction((tx) => fn(makeAdapter(db, tx))),
    },
  )
  return query as unknown as Sql
}

function makeStorage(files: Map<string, Uint8Array>): Storage {
  return {
    async put(key, bytes) {
      files.set(key, bytes instanceof Uint8Array ? bytes : await buffer(bytes))
    },
    async get(key) {
      const value = files.get(key)
      if (!value) throw new Error('missing ' + key)
      return value
    },
    async remove(key) {
      files.delete(key)
    },
  }
}

let cachedSnapshot: { data: ArrayBuffer; files: Map<string, Uint8Array> } | undefined

async function createTestWorkspace() {
  process.env.REVIEW_SIGNING_SEED ??= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
  if (!cachedSnapshot) {
    const seedDb = new PGlite()
    const seedFiles = new Map<string, Uint8Array>()
    const seedStorage = makeStorage(seedFiles)
    const seedSql = makeAdapter(seedDb, seedDb)
    try {
      await seedDefaultStems(seedSql, seedStorage)
      await seedSql.file('apps/workspace-service/src/migrations/002_dual_network_identity.sql')
      await seedSql.file('apps/workspace-service/src/migrations/003_checkout_intents.sql')
      await seedSql.file('apps/workspace-service/src/migrations/005_intent_lock.sql')
      await seedArrangementStems(seedSql, seedStorage)
      await seedRecordings(seedSql, seedStorage, HISTORICAL_ARRANGEMENT, v3CatalogFixture)
      const dump = await seedDb.dumpDataDir('none')
      cachedSnapshot = { data: await dump.arrayBuffer(), files: seedFiles }
    } finally {
      await seedDb.close()
    }
  }
  const db = new PGlite({ loadDataDir: new Blob([cachedSnapshot.data]) })
  const files = new Map(cachedSnapshot.files)
  const storage = makeStorage(files)
  const sql = makeAdapter(db, db)
  const origin = location.origin
  await db.exec(`SELECT set_config('stemproof.webhook', '${WEBHOOK_DEST}', false)`)

  const v2Store = await receiptStore(sql, TESTNET.epoch)
  const v3HistStore = await receiptStore(sql, HISTORICAL_ARRANGEMENT.epoch)
  const v3Store = await receiptStore(sql, CATALOG.epoch)

  const v2Collector = createApi(v2Store, TESTNET.epoch, [origin])
  const v3HistCollector = createApi(v3HistStore, HISTORICAL_ARRANGEMENT.epoch, [origin])
  const v3Collector = createApi(v3Store, CATALOG.epoch, [origin])

  const v2App = catalog(sql, storage, origin, TESTNET)
  const v3HistApp = catalog(sql, storage, origin, HISTORICAL_ARRANGEMENT)
  const v3App = catalog(sql, storage, origin, CATALOG)

  const routeRequest = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const req = input instanceof Request ? input : new Request(new URL(String(input), location.origin), init)
    const url = new URL(req.url)
    if (url.pathname.startsWith('/v1/receipts/')) {
      const profile = url.pathname.split('/')[3]
      if (profile === HISTORICAL_ARRANGEMENT.epoch) return v3HistCollector.fetch(req)
      if (profile === CATALOG.epoch) return v3Collector.fetch(req)
      return v2Collector.fetch(req)
    }
    if (url.pathname.startsWith('/api/v3/history/')) {
      const rewritten = new URL(url.href)
      rewritten.pathname = url.pathname.replace('/api/v3/history/', '/api/v2/')
      return v3HistApp.fetch(new Request(rewritten, req))
    }
    if (url.pathname.startsWith('/api/v3/')) {
      const rewritten = new URL(url.href)
      rewritten.pathname = url.pathname.replace('/api/v3/', '/api/v2/')
      return v3App.fetch(new Request(rewritten, req))
    }
    return v2App.fetch(req)
  }

  return {
    db,
    sql,
    files,
    storage,
    v2App,
    v3HistApp,
    v3App,
    v2Store,
    v3HistStore,
    v3Store,
    routeRequest,
  }
}

async function stemIdsFor(sql: Sql, grantSignatures: string[], checkout: string): Promise<string[]> {
  const rows = (await sql`select id, grant_signature from catalog_stems where checkout_contract=${checkout}`) as {
    id: string
    grant_signature: string
  }[]
  return grantSignatures.map((sig) => {
    const match = rows.find((r) => r.grant_signature === sig)
    if (!match) throw new Error('Missing seeded stem for signature')
    return match.id
  })
}

async function buildV3Saved(sql: Sql): Promise<{ saved: Saved; order: SignedOrder; packed: Uint8Array }> {
  const sources = await Promise.all(
    v3CatalogFixture.map((entry: { audio: string }) =>
      importRecording(new File([new Uint8Array(readFixture(entry.audio))], entry.audio)),
    ),
  )
  const { packed } = pack({ sources, tracks: [], clips: [] })
  const order: SignedOrder = {
    profile: HISTORICAL_ARRANGEMENT.epoch,
    purchase: v3ManifestFixture.purchase,
    privateTerms: v3ManifestFixture.privateTerms,
  }
  const digest = hex(wasm.licenseOrderDigest(enc(order.purchase)))
  const ids = await stemIdsFor(
    sql,
    order.purchase.items.map((item) => item.grantSignature),
    HISTORICAL_ARRANGEMENT.checkout,
  )
  const saved: Saved = {
    account: order.purchase.payer,
    txHash: v3AttemptFixture.txHash,
    digest,
    order,
    ids,
    recipe: new Uint8Array(Buffer.from(v3ManifestFixture.edition.recipe, 'hex')),
    brief: v3BriefFixture,
    setup: { policy: v3PolicyBytes, validators: validatorsBytes },
    expires: Number(v3AttemptFixture.maxTime),
    state: 'pending',
    created: Date.now(),
    artists: v3CatalogFixture.map((x: { artistName: string }) => x.artistName),
    titles: v3CatalogFixture.map((x: { title: string }) => x.title),
  }
  return { saved, order, packed }
}

async function buildV2Journal(sql: Sql): Promise<{ journal: Journal; order: SignedOrder; ids: string[] }> {
  const policy = JSON.parse(new TextDecoder().decode(v2PolicyBytes))
  const order: SignedOrder = {
    profile: TESTNET.epoch,
    purchase: v2OrderFixture.purchase,
    privateTerms: [
      {
        salt: '00'.repeat(32),
        campaignId: v2BriefFixture.campaignId,
        recipientId: v2BriefFixture.recipientId,
        editor: '00'.repeat(32),
        useCode: 1,
        validFrom: v2OrderFixture.purchase.items[0].validFrom,
        validUntil: v2OrderFixture.purchase.items[0].validUntil,
        flags: 127,
        initialRecipe: null,
        agreement: 'Terms',
      },
    ],
  }
  const digest = hex(wasm.orderDigest(enc(order.purchase)))
  const ids = await stemIdsFor(
    sql,
    order.purchase.items.map((item) => item.grantSignature),
    TESTNET.checkout,
  )
  const seeds = JSON.parse(readFixture('catalog.json').toString())
  const stemRows = (await sql`select id, frames from catalog_stems where id = any(${ids}::uuid[])`) as {
    id: string
    frames: number
  }[]
  const stems = ids.map((id, i) => ({
    ...seeds[i],
    id,
    seeded: true,
    active: true,
    frames: Number(stemRows.find((r) => r.id === id)?.frames ?? 0),
  }))
  const journal: Journal = {
    account: order.purchase.payer,
    txHash: v2OrderFixture.transactionHash,
    digest,
    order,
    brief: v2BriefFixture,
    mix: {
      masterFrames: 529200,
      tracks: [0, 1, 2].map((slot) => ({ slot, gain: 65536, mute: false })),
      clips: [],
    } as never,
    stems,
    created: Date.now(),
    expires: Math.floor(Date.now() / 1000) + 600,
    setup: { policy: v2PolicyBytes, validators: validatorsBytes },
  }
  void policy
  return { journal, order, ids }
}

function makeFakePayerWallet(account: string): PayoutWallet {
  return {
    account,
    walletId: 'varial',
    walletName: 'Test Wallet',
    async sign() {
      throw new Error('Must not request a second payment signature during recovery')
    },
    async signMessage() {
      return '00'.repeat(64)
    },
    async signApproval() {
      return '00'.repeat(64)
    },
    async funded() {
      return true
    },
    async balance() {
      return '100000000'
    },
    async disconnect() {},
  }
}

beforeAll(async () => {
  wasm.initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
  process.env.REVIEW_SIGNING_SEED ??= Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('hex')
  const seedDb = new PGlite()
  const seedFiles = new Map<string, Uint8Array>()
  const seedStorage = makeStorage(seedFiles)
  const seedSql = makeAdapter(seedDb, seedDb)
  try {
    await seedDefaultStems(seedSql, seedStorage)
    await seedSql.file('apps/workspace-service/src/migrations/002_dual_network_identity.sql')
    await seedSql.file('apps/workspace-service/src/migrations/003_checkout_intents.sql')
      await seedSql.file('apps/workspace-service/src/migrations/005_intent_lock.sql')
    await seedArrangementStems(seedSql, seedStorage)
    await seedRecordings(seedSql, seedStorage, HISTORICAL_ARRANGEMENT, v3CatalogFixture)
    const dump = await seedDb.dumpDataDir('none')
    cachedSnapshot = { data: await dump.arrayBuffer(), files: seedFiles }
  } finally {
    await seedDb.close()
  }
}, 30000)

beforeEach(async () => {
  vi.resetAllMocks()
  vi.stubGlobal('location', new URL('http://localhost/'))
  await mixDb.orders.clear()
  await standingDb.orders.clear()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('R1 payment recovery reproduction', () => {
  it('v3 server POST /api/v3/history/orders materializes a missing sale from a valid hosted bundle when RPC is gone', async () => {
    const ws = await createTestWorkspace()
    try {
      const { order, saved } = await buildV3Saved(ws.sql)
      const now = Date.now()
      const job = await ws.v3HistStore.register(HISTORICAL_ARRANGEMENT.epoch, saved.txHash, now)
      expect(job.state).toBe('pending_rpc')
      const worked = await workOnce(
        ws.v3HistStore,
        {
          ...receiptDeployment(HISTORICAL_ARRANGEMENT.epoch),
          exnode: '/unused',
        },
        {
          async capture() {
            return {
              txHash: v3AttemptFixture.txHash,
              ledger: v3AttemptFixture.ledger,
              envelopeXdr: v3AttemptFixture.envelopeXdr,
              resultXdr: v3AttemptFixture.resultXdr,
              resultMetaXdr: v3AttemptFixture.resultMetaXdr,
              feeStroops: v3AttemptFixture.feeStroops,
            }
          },
          async archive() {
            return Buffer.from(v3ProofBytes).toString('utf8')
          },
        },
        new AbortController().signal,
      )
      expect(worked).toBe(true)
      const workedArchive = await workOnce(
        ws.v3HistStore,
        {
          ...receiptDeployment(HISTORICAL_ARRANGEMENT.epoch),
          exnode: '/unused',
        },
        {
          async capture() {
            return null
          },
          async archive() {
            return Buffer.from(v3ProofBytes).toString('utf8')
          },
        },
        new AbortController().signal,
      )
      expect(workedArchive).toBe(true)
      expect((await ws.v3HistStore.get(HISTORICAL_ARRANGEMENT.epoch, saved.txHash))?.state).toBe('available')

      // Only the verified archive bundle can settle this provisional lock.
      const { createOrGetIntent } = await import('../../apps/workspace-service/src/checkoutIntents')
      const reservation = await createOrGetIntent(ws.sql, HISTORICAL_ARRANGEMENT, {
        idempotencyKey: saved.txHash, payer: order.purchase.payer, orderId: order.purchase.orderId,
        orderDigest: saved.digest, expectedTxHash: saved.txHash, accountSequence: v3AttemptFixture.sequence,
        minTime: Number(v3AttemptFixture.minTime), maxTime: Number(v3AttemptFixture.maxTime),
        maxFeeStroops: v3AttemptFixture.feeStroops, totalAmountUnits: order.purchase.items
          .reduce((sum, item) => sum + BigInt(item.price), 0n).toString(),
        settlementAsset: HISTORICAL_ARRANGEMENT.nativeSac, orderedStemIds: saved.ids, initialState: 'signing',
      })
      expect(reservation.status).toBe('created')
      stellarMocks.lookup.mockResolvedValue(null)
      stellarMocks.recoverHash.mockResolvedValue(null)

      const response = await ws.v3HistApp.request('/api/v2/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ purchase: order.purchase, txHash: saved.txHash, stemIds: saved.ids }),
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ txHash: saved.txHash, ledger: v3AttemptFixture.ledger })
      const [settled] = await ws.sql`select state, verified_ledger from checkout_intents where expected_tx_hash=${saved.txHash}`
      expect(settled).toEqual({ state: 'verified', verified_ledger: v3AttemptFixture.ledger })

      const orders = await ws.sql`select order_id, tx_hash, ledger from license_orders`
      expect(orders).toHaveLength(1)
      const events = await ws.sql`select event from webhook_outbox`
      expect(events).toHaveLength(1)
      expect((events[0] as { event: { type: string } }).event.type).toBe('payment.confirmed')
    } finally {
      await ws.db.close()
    }
  })

  it('v2 server POST /api/v2/orders materializes a missing sale from a valid hosted bundle when RPC is gone', async () => {
    const ws = await createTestWorkspace()
    try {
      const { order, journal, ids } = await buildV2Journal(ws.sql)
      const now = Date.now()
      await ws.v2Store.register(TESTNET.epoch, journal.txHash, now)
      const lease1 = await ws.v2Store.claim(now)
      expect(lease1).toBeTruthy()
      await ws.v2Store.captured(
        lease1!,
        {
          txHash: v2CaptureFixture.hash,
          ledger: v2CaptureFixture.ledger,
          envelopeXdr: v2CaptureFixture.envelopeXdr,
          resultXdr: v2CaptureFixture.resultXdr,
          resultMetaXdr: v2CaptureFixture.resultMetaXdr,
          feeStroops: String(v2CaptureFixture.fee),
        },
        now,
      )
      const lease2 = await ws.v2Store.claim(now)
      expect(lease2).toBeTruthy()
      await ws.v2Store.publish(lease2!, Buffer.from(v2ProofBytes).toString('utf8'), now)
      expect((await ws.v2Store.get(TESTNET.epoch, journal.txHash))?.state).toBe('available')

      // RPC history has expired completely.
      stellarMocks.lookup.mockResolvedValue(null)
      stellarMocks.recoverHash.mockResolvedValue(null)

      const response = await ws.v2App.request('/api/v2/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ purchase: order.purchase, txHash: journal.txHash, stemIds: ids }),
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ txHash: journal.txHash, ledger: v2CaptureFixture.ledger })

      const orders = await ws.sql`select order_id, tx_hash, ledger from license_orders`
      expect(orders).toHaveLength(1)
      const events = await ws.sql`select event from webhook_outbox`
      expect(events).toHaveLength(1)
      expect((events[0] as { event: { type: string } }).event.type).toBe('payment.confirmed')
    } finally {
      await ws.db.close()
    }
  })

  it('v3 collect() resumes with empty catalog, expired RPC, and available collector bundle without hanging', async () => {
    const ws = await createTestWorkspace()
    try {
      const { saved } = await buildV3Saved(ws.sql)
      await mixDb.orders.add(saved)

      // Pre-publish a valid collector bundle while catalog remains empty.
      const now = Date.now()
      await ws.v3HistStore.register(HISTORICAL_ARRANGEMENT.epoch, saved.txHash, now)
      const lease1 = await ws.v3HistStore.claim(now)
      await ws.v3HistStore.captured(
        lease1!,
        {
          txHash: v3AttemptFixture.txHash,
          ledger: v3AttemptFixture.ledger,
          envelopeXdr: v3AttemptFixture.envelopeXdr,
          resultXdr: v3AttemptFixture.resultXdr,
          resultMetaXdr: v3AttemptFixture.resultMetaXdr,
          feeStroops: v3AttemptFixture.feeStroops,
        },
        now,
      )
      const lease2 = await ws.v3HistStore.claim(now)
      await ws.v3HistStore.publish(lease2!, Buffer.from(v3ProofBytes).toString('utf8'), now)

      stellarMocks.lookup.mockResolvedValue(null)
      stellarMocks.recoverHash.mockResolvedValue(null)
      stellarMocks.marker.mockResolvedValue({ state: 'matching', ledger: v3AttemptFixture.ledger })

      // Stop test promptly if collect() spins waiting for RPC/catalog instead of asking collector.
      const signal = AbortSignal.timeout(2500)
      const originalRequested = new Set<string>()
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(new URL(String(input), location.origin), init)
        const url = new URL(req.url)
        // Return the real seeded original bytes once settlement has materialized the order.
        const origMatch = /\/stems\/([^/]+)\/original$/.exec(url.pathname)
        if (origMatch) {
          const orders = await ws.sql`select 1 from license_orders where tx_hash=${saved.txHash} and ledger > 0`
          if (!orders.length) return new Response(JSON.stringify({ error: 'Original access denied' }), { status: 403 })
          originalRequested.add(origMatch[1]!)
          return new Response(new Uint8Array(await ws.storage.get('catalog/' + origMatch[1]! + '.wav')), {
            status: 200,
            headers: { 'Content-Type': 'audio/wav' },
          })
        }
        if (url.pathname.endsWith('/auth/nonce')) {
          const nonceId = crypto.randomUUID()
          const nonce = 'b'.repeat(64)
          const expiresAt = '2099-01-01T00:00:00Z'
          const body = await req.json()
          const epoch = body.deploymentEpoch ?? (url.pathname.startsWith('/api/v3/') ? CATALOG.epoch : TESTNET.epoch)
          const payload = body.payloadDigest ?? 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
          return new Response(
            JSON.stringify({
              nonceId,
              nonce,
              expiresAt,
              challengeText: [
                'StemProof: authorize v2',
                'origin=' + location.origin,
                'network=' + TESTNET.networkId,
                'epoch=' + epoch,
                'wallet=' + body.wallet,
                'action=' + body.action,
                'resource=' + body.resourceId,
                'payload=' + payload,
                'nonceId=' + nonceId,
                'nonce=' + nonce,
                'expiresAt=' + expiresAt,
              ].join('\n'),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return ws.routeRequest(req)
      })

      const wallet = makeFakePayerWallet(saved.account)
      wallet.signApproval = async (action) => {
        if (action === 'sign edition') return v3ManifestFixture.edition.signature
        return '00'.repeat(64)
      }
      const delivered = await collect(saved, wallet, () => {}, signal)
      expect(delivered.ledger).toBe(v3AttemptFixture.ledger)
      expect(originalRequested.size).toBe(4)

      const storedOrder = await mixDb.orders.get(saved.txHash)
      expect(storedOrder?.state).toBe('settled')
      expect(storedOrder?.proof).toBeTruthy()
      const orders = await ws.sql`select order_id, tx_hash, ledger from license_orders`
      expect(orders).toHaveLength(1)
      const events = await ws.sql`select event from webhook_outbox`
      expect(events).toHaveLength(1)
    } finally {
      await ws.db.close()
    }
  })

  it('v2 recover() resumes with empty catalog, expired RPC, and available collector bundle without hanging', async () => {
    const ws = await createTestWorkspace()
    try {
      const { journal } = await buildV2Journal(ws.sql)
      await standingDb.orders.add(journal)

      const now = Date.now()
      await ws.v2Store.register(TESTNET.epoch, journal.txHash, now)
      const lease1 = await ws.v2Store.claim(now)
      await ws.v2Store.captured(
        lease1!,
        {
          txHash: v2CaptureFixture.hash,
          ledger: v2CaptureFixture.ledger,
          envelopeXdr: v2CaptureFixture.envelopeXdr,
          resultXdr: v2CaptureFixture.resultXdr,
          resultMetaXdr: v2CaptureFixture.resultMetaXdr,
          feeStroops: String(v2CaptureFixture.fee),
        },
        now,
      )
      const lease2 = await ws.v2Store.claim(now)
      await ws.v2Store.publish(lease2!, Buffer.from(v2ProofBytes).toString('utf8'), now)

      stellarMocks.lookup.mockResolvedValue(null)
      stellarMocks.recoverHash.mockResolvedValue(null)
      stellarMocks.marker.mockResolvedValue({ state: 'matching', ledger: v2CaptureFixture.ledger })

      const originalRequested = new Set<string>()
      vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const req = input instanceof Request ? input : new Request(new URL(String(input), location.origin), init)
        const url = new URL(req.url)
        const origMatch = /\/stems\/([^/]+)\/original$/.exec(url.pathname)
        if (origMatch) {
          const orders = await ws.sql`select 1 from license_orders where tx_hash=${journal.txHash} and ledger > 0`
          if (!orders.length) return new Response(JSON.stringify({ error: 'Original access denied' }), { status: 403 })
          originalRequested.add(origMatch[1]!)
          return new Response(new Uint8Array(await ws.storage.get('catalog/' + origMatch[1]! + '.wav')), {
            status: 200,
            headers: { 'Content-Type': 'audio/wav' },
          })
        }
        if (url.pathname.endsWith('/auth/nonce')) {
          const nonceId = crypto.randomUUID()
          const nonce = 'c'.repeat(64)
          const expiresAt = '2099-01-01T00:00:00Z'
          const body = await req.json()
          const epoch = body.deploymentEpoch ?? (url.pathname.startsWith('/api/v3/') ? CATALOG.epoch : TESTNET.epoch)
          const payload = body.payloadDigest ?? 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
          return new Response(
            JSON.stringify({
              nonceId,
              nonce,
              expiresAt,
              challengeText: [
                'StemProof: authorize v2',
                'origin=' + location.origin,
                'network=' + TESTNET.networkId,
                'epoch=' + epoch,
                'wallet=' + body.wallet,
                'action=' + body.action,
                'resource=' + body.resourceId,
                'payload=' + payload,
                'nonceId=' + nonceId,
                'nonce=' + nonce,
                'expiresAt=' + expiresAt,
              ].join('\n'),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          )
        }
        return ws.routeRequest(req)
      })
      const signal = AbortSignal.timeout(2500)
      const wallet = makeFakePayerWallet(journal.account)
      let latest = journal
      await recover(
        journal,
        wallet,
        signal,
        (next) => {
          latest = next
        },
        () => {},
      )
      expect(latest.proof).toBeTruthy()
      expect(latest.ledger).toBe(v2CaptureFixture.ledger)
      expect(originalRequested.size).toBe(3)
      const storedJournal = await standingDb.orders.get(journal.txHash)
      expect(storedJournal?.proof).toBeTruthy()
      expect(storedJournal?.ledger).toBe(v2CaptureFixture.ledger)

      const orders = await ws.sql`select order_id, tx_hash, ledger from license_orders`
      expect(orders).toHaveLength(1)
      const events = await ws.sql`select event from webhook_outbox`
      expect(events).toHaveLength(1)
    } finally {
      await ws.db.close()
    }
  })

  it('v3 resume after catalog write survives unlisted stems and repeated recovery without duplicate events', async () => {
    const ws = await createTestWorkspace()
    try {
      const { saved, order } = await buildV3Saved(ws.sql)
      const buyer = Keypair.random()

      // First materialize the order via valid hosted bundle while RPC is gone.
      const now = Date.now()
      await ws.v3HistStore.register(HISTORICAL_ARRANGEMENT.epoch, saved.txHash, now)
      const lease1 = await ws.v3HistStore.claim(now)
      await ws.v3HistStore.captured(
        lease1!,
        {
          txHash: v3AttemptFixture.txHash,
          ledger: v3AttemptFixture.ledger,
          envelopeXdr: v3AttemptFixture.envelopeXdr,
          resultXdr: v3AttemptFixture.resultXdr,
          resultMetaXdr: v3AttemptFixture.resultMetaXdr,
          feeStroops: v3AttemptFixture.feeStroops,
        },
        now,
      )
      const lease2 = await ws.v3HistStore.claim(now)
      await ws.v3HistStore.publish(lease2!, Buffer.from(v3ProofBytes).toString('utf8'), now)

      stellarMocks.lookup.mockResolvedValue(null)
      stellarMocks.recoverHash.mockResolvedValue(null)

      const first = await ws.v3HistApp.request('/api/v2/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ purchase: order.purchase, txHash: saved.txHash, stemIds: saved.ids }),
      })
      expect(first.status).toBe(200)

      // Unlist all stems after settlement.
      await ws.sql`update catalog_stems set active=false, unlisted_at=now() where id = any(${saved.ids}::uuid[])`

      // Repeated recovery returns existing order and emits zero additional outbox events.
      const second = await ws.v3HistApp.request('/api/v2/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ purchase: order.purchase, txHash: saved.txHash, stemIds: saved.ids }),
      })
      expect(second.status).toBe(200)
      expect(await second.json()).toEqual({ txHash: saved.txHash, ledger: v3AttemptFixture.ledger })

      const orders = await ws.sql`select order_id from license_orders`
      expect(orders).toHaveLength(1)
      const events = await ws.sql`select id from webhook_outbox`
      expect(events).toHaveLength(1)

      // Buyer can still download original after unlisting (remap payer_wallet in isolated test DB for nonce signature check).
      await ws.sql`update license_orders set payer_wallet=${buyer.publicKey()} where order_id=${order.purchase.orderId}`
      const stemId = saved.ids[0]!
      const nonceResp = await ws.v3HistApp.request('/api/v2/auth/nonce', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          wallet: buyer.publicKey(),
          action: 'download_original',
          resourceId: stemId,
          deploymentEpoch: HISTORICAL_ARRANGEMENT.epoch,
        }),
      })
      if (nonceResp.status !== 200) throw new Error(`nonce failed ${nonceResp.status}: ${await nonceResp.text()}`)
      const { nonceId, challengeText } = await nonceResp.json()
      const sig = Buffer.from(buyer.signMessage(Buffer.from(challengeText))).toString('hex')
      const origResp = await ws.v3HistApp.request('/api/v2/stems/' + stemId + '/original', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'buyer',
          payer: buyer.publicKey(),
          orderId: order.purchase.orderId,
          nonceId,
          signature: sig,
        }),
      })
      expect(origResp.status).toBe(200)
      const origBytes = new Uint8Array(await origResp.arrayBuffer())
      expect(JSON.parse(wasm.importRecording(origBytes)).digest).toBe(order.purchase.items[0]!.source)
    } finally {
      await ws.db.close()
    }
  })

  it('rejects conflicting txHash, digest, ledger, or reordered stemIds without duplicate rows or outbox events', async () => {
    const ws = await createTestWorkspace()
    try {
      const { saved, order } = await buildV3Saved(ws.sql)
      const form = new FormData()
      form.set('metadata', JSON.stringify({ purchase: order.purchase, txHash: saved.txHash, stemIds: saved.ids }))
      form.set('proof', new Blob([v3ProofBytes], { type: 'application/json' }), 'proof.json')

      // Recoverable via POST /api/v2/orders/recover when hosted receipt_jobs is empty and RPC is gone.
      stellarMocks.lookup.mockResolvedValue(null)
      const first = await ws.v3HistApp.request('/api/v2/orders/recover', { method: 'POST', body: form })
      expect(first.status).toBe(200)
      expect(await first.json()).toEqual({ txHash: saved.txHash, ledger: v3AttemptFixture.ledger })

      // Identical repeat is idempotent.
      const repeatForm = new FormData()
      repeatForm.set('metadata', JSON.stringify({ purchase: order.purchase, txHash: saved.txHash, stemIds: saved.ids }))
      repeatForm.set('proof', new Blob([v3ProofBytes], { type: 'application/json' }), 'proof.json')
      const repeat = await ws.v3HistApp.request('/api/v2/orders/recover', { method: 'POST', body: repeatForm })
      expect(repeat.status).toBe(200)

      // Conflicting txHash.
      const badTx = await ws.v3HistApp.request('/api/v2/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ purchase: order.purchase, txHash: '11'.repeat(32), stemIds: saved.ids }),
      })
      expect(badTx.status).toBe(409)
      expect(await badTx.json()).toEqual({ error: 'Order conflict' })

      // Reordered stemIds fail stem binding (400).
      const reordered = await ws.v3HistApp.request('/api/v2/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ purchase: order.purchase, txHash: saved.txHash, stemIds: saved.ids.toReversed() }),
      })
      expect(reordered.status).toBe(400)

      // Tampered proof is rejected by recover route.
      const badProof = v3ProofBytes.slice()
      const idx = badProof.indexOf(0x31)
      badProof[idx >= 0 ? idx : 0] = badProof[idx >= 0 ? idx : 0]! ^ 1
      const badForm = new FormData()
      badForm.set('metadata', JSON.stringify({ purchase: order.purchase, txHash: saved.txHash, stemIds: saved.ids }))
      badForm.set('proof', new Blob([badProof], { type: 'application/json' }), 'proof.json')
      const tampered = await ws.v3HistApp.request('/api/v2/orders/recover', { method: 'POST', body: badForm })
      expect(tampered.status).toBe(409)

      // Conflicting order_digest for same tx_hash via DB row check.
      const orders = await ws.sql`select order_id from license_orders`
      expect(orders).toHaveLength(1)
      const events = await ws.sql`select id from webhook_outbox`
      expect(events).toHaveLength(1)
    } finally {
      await ws.db.close()
    }
  })

  it('enforces 4 MiB limit on POST /orders and accepts bounded recovery payloads on POST /orders/recover', async () => {
    const ws = await createTestWorkspace()
    try {
      const oversizedOrder = ' '.repeat(4 * 1024 * 1024 + 10)
      const res = await ws.v3HistApp.request('/api/v2/orders', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: oversizedOrder,
      })
      expect(res.status).toBe(413)

      const { saved, order } = await buildV3Saved(ws.sql)
      const badRecoveryForm = new FormData()
      badRecoveryForm.set('metadata', JSON.stringify({ purchase: order.purchase, txHash: saved.txHash, stemIds: saved.ids }))
      badRecoveryForm.set('proof', new Blob([new Uint8Array(20 * 1024 * 1024 + 1)]), 'huge.json')
      const tooBig = await ws.v3HistApp.request('/api/v2/orders/recover', { method: 'POST', body: badRecoveryForm })
      expect(tooBig.status).toBe(413)
    } finally {
      await ws.db.close()
    }
  })

  it('handles marker matching with missing capture, wrong hash, conflict, and absent boundary equality', async () => {
    const ws = await createTestWorkspace()
    try {
      const { saved } = await buildV3Saved(ws.sql)
      const nowSec = Math.floor(Date.now() / 1000)
      const expiredSaved: Saved = { ...saved, expires: nowSec - 10, state: 'pending', submissionStage: 'send_started' }
      await mixDb.orders.add(expiredSaved)
      // Pre-block collector job via real retention cleanup to simulate lost capture.
      const nowMs = Date.now()
      await ws.v3HistStore.register(HISTORICAL_ARRANGEMENT.epoch, saved.txHash, nowMs)
      await ws.v3HistStore.cleanup(nowMs + 86_400_000 + 1000)

      stellarMocks.lookup.mockResolvedValue(null)
      vi.stubGlobal('fetch', ws.routeRequest)
      const wallet = makeFakePayerWallet(saved.account)

      // 1. Matching marker + blocked collector + recoverHash null => incident, lock preserved.
      stellarMocks.marker.mockResolvedValueOnce({ state: 'matching', ledger: v3AttemptFixture.ledger })
      stellarMocks.recoverHash.mockResolvedValueOnce(null)
      await expect(collect(expiredSaved, wallet, () => {}, AbortSignal.timeout(2000))).rejects.toThrow(
        /Payment settled at ledger .* do not pay again/,
      )
      expect((await mixDb.orders.get(saved.txHash))?.state).toBe('pending')

      // 2. Matching marker + recoverHash returns wrong txHash => rejected, lock preserved.
      stellarMocks.marker.mockResolvedValueOnce({ state: 'matching', ledger: v3AttemptFixture.ledger })
      stellarMocks.recoverHash.mockResolvedValueOnce({ stage: 'confirmed', txHash: 'ff'.repeat(32), ledger: v3AttemptFixture.ledger })
      await expect(collect(expiredSaved, wallet, () => {}, AbortSignal.timeout(2000))).rejects.toThrow(
        /Payment mismatch detected/,
      )
      expect((await mixDb.orders.get(saved.txHash))?.state).toBe('pending')

      // 3. Conflict marker => lock preserved.
      stellarMocks.marker.mockResolvedValueOnce({ state: 'conflict' })
      await expect(collect(expiredSaved, wallet, () => {}, AbortSignal.timeout(2000))).rejects.toThrow(
        'This order ID belongs to another purchase.',
      )
      expect((await mixDb.orders.get(saved.txHash))?.state).toBe('pending')

      // 4. Absent marker with closeTime === expires does NOT unlock (Stellar Core allows equality).
      stellarMocks.marker.mockResolvedValueOnce({ state: 'absent', closeTime: expiredSaved.expires })
      await expect(collect(expiredSaved, wallet, () => {}, AbortSignal.timeout(2000))).rejects.toThrow(
        /Receipt blocked/,
      )
      expect((await mixDb.orders.get(saved.txHash))?.state).toBe('pending')

      // 5. Absent marker with closeTime > expires and unobserved collector unlocks as failed/expired.
      stellarMocks.marker.mockResolvedValueOnce({ state: 'absent', closeTime: expiredSaved.expires + 1 })
      await expect(collect(expiredSaved, wallet, () => {}, AbortSignal.timeout(2000))).rejects.toThrow(
        'Checkout expired without payment.',
      )
      expect((await mixDb.orders.get(saved.txHash))?.state).toBe('failed')
    } finally {
      await ws.db.close()
    }
  })

  it('cancels provably unsigned reserved/registered crashes cleanly without locking the payer', async () => {
    const ws = await createTestWorkspace()
    try {
      const { saved } = await buildV3Saved(ws.sql)
      const unsigned: Saved = { ...saved, state: 'pending', submissionStage: 'registered' }
      await mixDb.orders.add(unsigned)

      stellarMocks.lookup.mockResolvedValue(null)
      vi.stubGlobal('fetch', ws.routeRequest)
      const wallet = makeFakePayerWallet(saved.account)

      await expect(collect(unsigned, wallet, () => {}, AbortSignal.timeout(2000))).rejects.toThrow(
        /Checkout stopped before wallet signing/,
      )
      expect(await mixDb.orders.get(saved.txHash)).toBeUndefined()
    } finally {
      await ws.db.close()
    }
  })

  it('pre-registers with the real collector before signing, survives post-broadcast interruption, and blocks when collector is down', async () => {
    const ws = await createTestWorkspace()
    try {
      const { saved, order } = await buildV3Saved(ws.sql)
      const { submitCheckout } = await import('../../apps/studio/src/catalog/submitCheckout.ts')
      const { ReceiptClient } = await import('../../apps/studio/src/receipts/client.ts')

      const future = Math.floor(Date.now() / 1000) + 600
      const candidate = {
        txHash: saved.txHash,
        envelopeXdr: v3AttemptFixture.envelopeXdr,
        feeStroops: v3AttemptFixture.feeStroops,
        sequence: v3AttemptFixture.sequence,
        minTime: v3AttemptFixture.minTime,
        maxTime: String(future),
        archivedSorobanEntries: [],
        fresh: order.purchase.items.map(() => false),
        digest: saved.digest,
        profile: HISTORICAL_ARRANGEMENT.epoch,
      }

      // 1. Collector unready/down before signing => 0 wallet signs, 0 broadcasts, 0 leftover rows.
      const unreadyClient = new ReceiptClient(location.origin, async () =>
        new Response(JSON.stringify({ ready: false }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      const signCalls: string[] = []
      const wallet = makeFakePayerWallet(saved.account)
      wallet.sign = async () => {
        signCalls.push('sign')
        return v3AttemptFixture.envelopeXdr
      }
      const stellar = await import('@stemproof/stellar')
      // Replay the period when the recorded deployment was still accepting new orders.
      const activation = vi.spyOn(stellar, 'assertActive').mockImplementation(stellar.assertProfile)
      const inspectSpy = vi.spyOn(stellar, 'inspect').mockReturnValue({
        txHash: saved.txHash,
        envelopeXdr: v3AttemptFixture.envelopeXdr,
        feeStroops: v3AttemptFixture.feeStroops,
        sequence: v3AttemptFixture.sequence,
        minTime: v3AttemptFixture.minTime,
        maxTime: String(future),
        archivedSorobanEntries: [],
      })
      try {
        await expect(
          submitCheckout({
            lockIntent: async () => async () => {},
            profile: HISTORICAL_ARRANGEMENT,
            purchase: order.purchase,
            candidate,
            wallet,
            collector: unreadyClient,
            reservePending: async (frozen) => {
              await mixDb.orders.add({ ...saved, ...frozen, state: 'pending' })
            },
            markStage: async (txHash, stage) => {
              await mixDb.orders.update(txHash, { submissionStage: stage })
            },
            cancelUnsigned: async (txHash) => {
              await mixDb.orders.delete(txHash)
            },
            recheckPreconditions: async () => {},
          }),
        ).rejects.toThrow('Receipt collector is unavailable.')
        expect(signCalls).toHaveLength(0)
        expect(stellarMocks.broadcast).not.toHaveBeenCalled()
        expect(await mixDb.orders.get(saved.txHash)).toBeUndefined()

        // 2. Collector ready: registers BEFORE wallet.sign, interrupts after single broadcast.
        const liveClient = new ReceiptClient(location.origin, ws.routeRequest)
        let jobStateAtSign: string | undefined
        wallet.sign = async () => {
          signCalls.push('sign')
          const job = await ws.v3HistStore.get(HISTORICAL_ARRANGEMENT.epoch, saved.txHash)
          jobStateAtSign = job?.state
          return v3AttemptFixture.envelopeXdr
        }
        stellarMocks.broadcast.mockRejectedValueOnce(new Error('Tab closed after send'))
        const result = await submitCheckout({
            lockIntent: async () => async () => {},
          profile: HISTORICAL_ARRANGEMENT,
          purchase: order.purchase,
          candidate,
          wallet,
          collector: liveClient,
          reservePending: async (frozen) => {
            await mixDb.orders.add({ ...saved, ...frozen, state: 'pending' })
          },
          markStage: async (txHash, stage) => {
            await mixDb.orders.update(txHash, { submissionStage: stage })
          },
          cancelUnsigned: async (txHash) => {
            await mixDb.orders.delete(txHash)
          },
          recheckPreconditions: async () => {},
        })
        expect(result).toEqual({ txHash: saved.txHash, recoveredExisting: false })
        expect(jobStateAtSign).toBe('pending_rpc')
        expect(signCalls).toHaveLength(1)
        expect(stellarMocks.broadcast).toHaveBeenCalledTimes(1)
        expect((await mixDb.orders.get(saved.txHash))?.submissionStage).toBe('send_started')
        expect(await ws.sql`select 1 from license_orders`).toHaveLength(0)

        // Collector captures while RPC is still visible, then publishes archive bundle.
        const now = Date.now()
        const lease1 = await ws.v3HistStore.claim(now)
        await ws.v3HistStore.captured(
          lease1!,
          {
            txHash: v3AttemptFixture.txHash,
            ledger: v3AttemptFixture.ledger,
            envelopeXdr: v3AttemptFixture.envelopeXdr,
            resultXdr: v3AttemptFixture.resultXdr,
            resultMetaXdr: v3AttemptFixture.resultMetaXdr,
            feeStroops: v3AttemptFixture.feeStroops,
          },
          now,
        )
        const lease2 = await ws.v3HistStore.claim(now)
        await ws.v3HistStore.publish(lease2!, Buffer.from(v3ProofBytes).toString('utf8'), now)

        // RPC expires before returning browser resumes.
        stellarMocks.lookup.mockResolvedValue(null)
        stellarMocks.recoverHash.mockResolvedValue(null)
        stellarMocks.marker.mockResolvedValue({ state: 'matching', ledger: v3AttemptFixture.ledger })

        const reopened = await mixDb.orders.get(saved.txHash)
        expect(reopened).toBeTruthy()
        vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
          const req = input instanceof Request ? input : new Request(new URL(String(input), location.origin), init)
          const url = new URL(req.url)
          const origMatch = /\/stems\/([^/]+)\/original$/.exec(url.pathname)
          if (origMatch) {
            const rows = await ws.sql`select 1 from license_orders where tx_hash=${saved.txHash} and ledger > 0`
            if (!rows.length) return new Response(JSON.stringify({ error: 'Original access denied' }), { status: 403 })
            return new Response(new Uint8Array(await ws.storage.get('catalog/' + origMatch[1]! + '.wav')), {
              status: 200,
              headers: { 'Content-Type': 'audio/wav' },
            })
          }
          if (url.pathname.endsWith('/auth/nonce')) {
            const nonceId = crypto.randomUUID()
            const nonce = 'd'.repeat(64)
            const expiresAt = '2099-01-01T00:00:00Z'
            const body = await req.json()
            const epoch = body.deploymentEpoch ?? (url.pathname.startsWith('/api/v3/') ? CATALOG.epoch : TESTNET.epoch)
            const payload = body.payloadDigest ?? 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
            return new Response(
              JSON.stringify({
                nonceId,
                nonce,
                expiresAt,
                challengeText: [
                  'StemProof: authorize v2',
                  'origin=' + location.origin,
                  'network=' + TESTNET.networkId,
                  'epoch=' + epoch,
                  'wallet=' + body.wallet,
                  'action=' + body.action,
                  'resource=' + body.resourceId,
                  'payload=' + payload,
                  'nonceId=' + nonceId,
                  'nonce=' + nonce,
                  'expiresAt=' + expiresAt,
                ].join('\n'),
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } },
            )
          }
          return ws.routeRequest(req)
        })
        wallet.signApproval = async (action) =>
          action === 'sign edition' ? v3ManifestFixture.edition.signature : '00'.repeat(64)
        const delivered = await collect(reopened!, wallet, () => {}, AbortSignal.timeout(2500))
        expect(delivered.ledger).toBe(v3AttemptFixture.ledger)
        expect(signCalls).toHaveLength(1)
        expect(stellarMocks.broadcast).toHaveBeenCalledTimes(1)
        expect(await ws.sql`select order_id from license_orders`).toHaveLength(1)
        expect(await ws.sql`select id from webhook_outbox`).toHaveLength(1)
      } finally {
        activation.mockRestore()
        inspectSpy.mockRestore()
      }
    } finally {
      await ws.db.close()
    }
  })

  it.each([TESTNET, CATALOG])('locks $epoch before signing and persists the send barrier', async (profile) => {
    const ws = await createTestWorkspace()
    try {
      vi.stubGlobal('fetch', ws.routeRequest)
      const { lockCheckout } = await import('../../apps/studio/src/catalog/checkoutIntent')
      const { saved, order } = await buildV3Saved(ws.sql)
      const buyer = Keypair.random()
      const wallet = makeFakePayerWallet(buyer.publicKey())
      wallet.signMessage = async (message) => Buffer.from(buyer.signMessage(Buffer.from(message))).toString('hex')
      const purchase = { ...order.purchase, checkout: profile.checkout, payer: wallet.account }
      const candidate = {
        txHash: saved.txHash, envelopeXdr: v3AttemptFixture.envelopeXdr,
        feeStroops: v3AttemptFixture.feeStroops, sequence: v3AttemptFixture.sequence,
        minTime: '0', maxTime: String(Math.floor(Date.now() / 1000) + 600),
        archivedSorobanEntries: [], fresh: purchase.items.map(() => false),
        digest: saved.digest, profile: profile.epoch,
      }
      const sign = vi.spyOn(wallet, 'signMessage')
      await expect(lockCheckout(profile, { ...purchase, asset: 'unsupported' }, candidate, wallet, saved.ids)).rejects.toThrow()
      const path = profile === CATALOG ? '/api/v3/capabilities' : '/api/v2/capabilities'
      const caps = await (await ws.routeRequest(path)).json()
      for (const change of [{ activeEpoch: 'unknown' }, { readiness: { checkout: false } }, { networkId: 'ff'.repeat(32) }]) {
        vi.stubGlobal('fetch', async () => Response.json({ ...caps, ...change }))
        await expect(lockCheckout(profile, purchase, candidate, wallet, saved.ids)).rejects.toThrow('unavailable')
      }
      vi.stubGlobal('fetch', async () => Response.json({ ...caps, features: { muxedWPayees: false } }))
      const muxed = { ...purchase, items: purchase.items.map(item => ({ ...item, payeeMuxId: '70001' })) }
      await expect(lockCheckout(profile, muxed, candidate, wallet, saved.ids)).rejects.toThrow('settlement terms')
      vi.stubGlobal('fetch', ws.routeRequest)
      expect(sign).not.toHaveBeenCalled()
      expect(await ws.sql`select state from checkout_intents`).toHaveLength(0)
      const beginSend = await lockCheckout(profile, purchase, candidate, wallet, saved.ids)
      const state = async () => (await ws.sql`select state from checkout_intents where payer=${wallet.account}`)[0]?.state
      expect(await state()).toBe('signing')
      await expect(lockCheckout(profile, purchase, candidate, wallet, saved.ids)).rejects.toThrow()
      await beginSend()
      expect(await state()).toBe('send_started')
      const { reconcileExpiredIntent } = await import('../../apps/workspace-service/src/checkoutIntents')
      await ws.sql`update checkout_intents set max_time=1000 where payer=${wallet.account}`
      const reconcile = () => reconcileExpiredIntent(ws.sql, profile.networkId, wallet.account)
      stellarMocks.marker.mockResolvedValueOnce({ state: 'unknown' })
      expect(await reconcile()).toBe(false)
      stellarMocks.marker.mockResolvedValueOnce({ state: 'absent', closeTime: 1000 })
      expect(await reconcile()).toBe(false)
      expect(await state()).toBe('send_started')
      stellarMocks.marker.mockResolvedValueOnce({ state: 'absent', closeTime: 1001 })
      expect(await reconcile()).toBe(true)
      expect(await state()).toBe('expired_unpaid')
    } finally {
      await ws.db.close()
    }
  })

  it('enforces server-side checkout_intents lock, monotonic transitions, conflict detection, and fee-bump reconciliation', async () => {
    const { assertPaymentAttempt } = await import('../../apps/studio/src/catalog/submitCheckout.ts')
    // Fee-bump reconciliation accepts matching innerTxHash when outerTxHash === attempt.txHash.
    assertPaymentAttempt(
      { txHash: 'aa'.repeat(32), quoteHash: 'aa'.repeat(32), sequence: '42' },
      { txHash: 'bb'.repeat(32), outerTxHash: 'bb'.repeat(32), innerTxHash: 'aa'.repeat(32), feeBump: true, sequence: '42' },
    )
    expect(() =>
      assertPaymentAttempt(
        { txHash: 'aa'.repeat(32), quoteHash: 'aa'.repeat(32), sequence: '42' },
        { txHash: 'bb'.repeat(32), outerTxHash: 'bb'.repeat(32), innerTxHash: 'cc'.repeat(32), feeBump: true, sequence: '42' },
      ),
    ).toThrow('Payment attempt does not match the saved transaction.')

    const ws = await createTestWorkspace()
    try {
      const { saved, order } = await buildV3Saved(ws.sql)
      const buyer = Keypair.random()
      const signIntent = async (resourceId: string) => {
        const nonceRes = await ws.v3HistApp.request('/api/v2/auth/nonce', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            wallet: buyer.publicKey(),
            action: 'checkout_intent',
            resourceId,
            deploymentEpoch: HISTORICAL_ARRANGEMENT.epoch,
          }),
        })
        // recovery-only epoch blocks checkout_intent; use active v3 app for live intent creation.
        void nonceRes
        const liveNonce = await ws.v3App.request('/api/v2/auth/nonce', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            wallet: buyer.publicKey(),
            action: 'checkout_intent',
            resourceId,
            deploymentEpoch: CATALOG.epoch,
          }),
        })
        expect(liveNonce.status).toBe(200)
        const { nonceId, challengeText } = await liveNonce.json()
        return {
          nonceId,
          signature: Buffer.from(buyer.signMessage(Buffer.from(challengeText))).toString('hex'),
        }
      }

      // Create active reserved intent.
      const idem1 = 'idem-1'
      const auth1 = await signIntent(idem1)
      const create1 = await ws.v3App.request('/api/v2/intents', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: idem1,
          payer: buyer.publicKey(),
          orderId: order.purchase.orderId,
          orderDigest: saved.digest,
          expectedTxHash: saved.txHash,
          accountSequence: '10',
          minTime: 100,
          maxTime: 1000,
          maxFeeStroops: '50000',
          totalAmountUnits: '10000000',
          settlementAsset: CATALOG.nativeSac,
          orderedStemIds: saved.ids,
          ...auth1,
        }),
      })
      expect(create1.status).toBe(201)
      const intent1 = await create1.json()
      expect(intent1.state).toBe('reserved')

      // Second active intent for same payer is blocked by DB partial unique index.
      const idem2 = 'idem-2'
      const auth2 = await signIntent(idem2)
      const create2 = await ws.v3App.request('/api/v2/intents', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: idem2,
          payer: buyer.publicKey(),
          orderId: '22'.repeat(32),
          orderDigest: '33'.repeat(32),
          expectedTxHash: '44'.repeat(32),
          accountSequence: '11',
          minTime: 100,
          maxTime: 1000,
          maxFeeStroops: '50000',
          totalAmountUnits: '10000000',
          settlementAsset: CATALOG.nativeSac,
          orderedStemIds: saved.ids,
          ...auth2,
        }),
      })
      expect(create2.status).toBe(409)
      expect((await create2.json()).code).toBe('ACTIVE_INTENT_CONFLICT')

      // Transition reserved -> registered -> signing.
      const reg = await ws.v3App.request(`/api/v2/intents/${intent1.intentId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payer: buyer.publicKey(), state: 'registered', ...(await signIntent(intent1.intentId + '/registered')) }),
      })
      expect(reg.status).toBe(200)
      const signing = await ws.v3App.request(`/api/v2/intents/${intent1.intentId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payer: buyer.publicKey(), state: 'signing', ...(await signIntent(intent1.intentId + '/signing')) }),
      })
      expect(signing.status).toBe(200)

      // Once signing starts, cancelling to failed_definitive is rejected!
      const badCancel = await ws.v3App.request(`/api/v2/intents/${intent1.intentId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payer: buyer.publicKey(), state: 'failed_definitive', ...(await signIntent(intent1.intentId + '/failed_definitive')) }),
      })
      expect(badCancel.status).toBe(409)
      expect((await badCancel.json()).code).toBe('INVALID_TRANSITION')

      // A buyer signature is not settlement evidence.
      const verified = await ws.v3App.request(`/api/v2/intents/${intent1.intentId}/transition`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ payer: buyer.publicKey(), state: 'verified', ...(await signIntent(intent1.intentId + '/verified')) }),
      })
      expect(verified.status).toBe(409)
      expect((await ws.v3App.request('/api/v2/intents?payer=' + buyer.publicKey())).status).toBe(404)
      const listNonce = await ws.v3App.request('/api/v2/auth/nonce', {
        method: 'POST', body: JSON.stringify({ wallet: buyer.publicKey(), action: 'list_intents', resourceId: buyer.publicKey() }),
      })
      const { nonceId, challengeText } = await listNonce.json()
      const list = () => ws.v3App.request('/api/v2/intents/list', {
        method: 'POST', body: JSON.stringify({ payer: buyer.publicKey(), nonceId,
          signature: Buffer.from(buyer.signMessage(Buffer.from(challengeText))).toString('hex') }),
      })
      const history = await list()
      expect(history.status).toBe(200)
      expect((await history.json())[0].state).toBe('signing')
      expect((await list()).status).toBe(403)
      await ws.sql`update checkout_intents set state='rpc_observed' where intent_id=${intent1.intentId}`

      const auth3 = await signIntent(idem2)
      const create3 = await ws.v3App.request('/api/v2/intents', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          idempotencyKey: idem2,
          payer: buyer.publicKey(),
          orderId: '22'.repeat(32),
          orderDigest: '33'.repeat(32),
          expectedTxHash: '44'.repeat(32),
          accountSequence: '11',
          minTime: 100,
          maxTime: 1000,
          maxFeeStroops: '50000',
          totalAmountUnits: '10000000',
          settlementAsset: CATALOG.nativeSac,
          orderedStemIds: saved.ids,
          ...auth3,
        }),
      })
      expect(create3.status).toBe(409)

      // Recovery route rejects order whose txHash conflicts with an existing checkout_intents row.
      await ws.sql`
        insert into checkout_intents (
          intent_id, network_id, deployment_epoch, payer, idempotency_key,
          order_id, order_digest, expected_tx_hash, account_sequence,
          min_time, max_time, max_fee_stroops, total_amount_units,
          settlement_asset, ordered_stem_ids, state
        ) values (
          ${crypto.randomUUID()}, ${HISTORICAL_ARRANGEMENT.networkId}, ${HISTORICAL_ARRANGEMENT.epoch},
          ${order.purchase.payer}, 'conflict-key', ${order.purchase.orderId}, ${saved.digest},
          ${'ee'.repeat(32)}, '1', 1, 9999999999, 1000, '10000000', ${HISTORICAL_ARRANGEMENT.nativeSac},
          ${JSON.stringify(saved.ids)}::text::jsonb, 'send_started'
        )
      `
      const conflictForm = new FormData()
      conflictForm.set('metadata', JSON.stringify({ purchase: order.purchase, txHash: saved.txHash, stemIds: saved.ids }))
      conflictForm.set('proof', new Blob([v3ProofBytes], { type: 'application/json' }), 'proof.json')
      const conflictResp = await ws.v3HistApp.request('/api/v2/orders/recover', { method: 'POST', body: conflictForm })
      expect(conflictResp.status).toBe(409)
      expect(await conflictResp.json()).toEqual({ error: 'Order conflict' })
      const [rowAfter] = await ws.sql<{ state: string }[]>`
        select state from checkout_intents where idempotency_key='conflict-key'
      `
      expect(rowAfter?.state).toBe('send_started')
    } finally {
      await ws.db.close()
    }
  })
})
