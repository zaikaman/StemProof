import { checkNetwork, rpcServer } from '../../../packages/stellar/src/network.ts'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type postgres from 'postgres'
import { z } from 'zod'
import * as wasm from '../../../generated/stemproof.js'
import { TESTNET as net } from '../../../packages/stellar/src/deployment.ts'
import { lookup } from '../../../packages/stellar/src/lookup.ts'
import type { Purchase } from '../../../packages/stellar/src/types.ts'

export interface Storage {
  get(key: string): Promise<Uint8Array>
  put(key: string, bytes: Uint8Array): Promise<void>
  remove(key: string): Promise<void>
}
const file = (name: string) => readFileSync(new URL('../../../' + name, import.meta.url))
wasm.initSync({ module: file('generated/stemproof_bg.wasm') })
const validators = file('fixtures/trust/validators.toml').toString()
const validatorsSha256 = createHash('sha256').update(validators).digest('hex')
const { networkId, checkout, nativeSac, deploymentWasmHash, firstLedger, epoch: profile } = net
const snapshot = JSON.parse(file('fixtures/trust/policy.json').toString())
async function livePolicy() {
  const head = await checkNetwork(rpcServer(net), net)
  // Limit each portable policy to the same coverage span as the reviewed snapshot.
  const span = snapshot.lastLedger - snapshot.firstLedger
  const policy = {
    schema: 'stemproof/policy/2',
    networkPassphrase: net.networkPassphrase,
    epoch: profile,
    checkout,
    nativeSac,
    deploymentWasmHash,
    firstLedger,
    lastLedger: Math.min(0xffffffff, head + span),
    protocol: net.protocol,
    validatorFileSha256: validatorsSha256,
    issuedAt: String(Math.floor(Date.now() / 1000)),
    signers: [],
  }
  return { ...policy, policyId: createHash('sha256').update(JSON.stringify(policy)).digest('hex') }
}
const encode = (v: unknown) => Buffer.from(JSON.stringify(v))
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^\P{Cc}+$/u)
const decimal = z.string().regex(/^(0|[1-9]\d{0,19})$/)
const wallet = z.string().refine(wasm.validPayout)
const grantSchema = z.strictObject({
  networkId: z.literal(networkId),
  checkout: z.literal(checkout),
  nativeSac: z.literal(nativeSac),
  slot: z.int().min(0).max(2),
  musician: hash,
  payee: wallet,
  source: hash,
  minPrice: decimal,
  allowedFlags: z.int().min(0).max(255),
  useCode: z.literal(1),
  validFrom: decimal,
  validUntil: decimal,
  agreementDigest: hash,
})
const submission = z.strictObject({
  title: label,
  artistName: label,
  grant: grantSchema,
  agreement: z
    .string()
    .min(1)
    .refine((s) => Buffer.byteLength(s) <= 16384 && !/\p{Cc}/u.test(s.replace(/[\t\r\n]/g, ''))),
  grantSignature: z.string().regex(/^[a-f0-9]{128}$/),
})
export function validateStem(data: unknown, audio: Uint8Array) {
  const stem = submission.parse(data)
  const { grant: g, agreement, grantSignature } = stem
  const { frames, digest } = JSON.parse(wasm.importMono(audio))
  if (
    frames > 1440000 ||
    digest !== g.source ||
    BigInt(g.validUntil) > 253402300799n ||
    hex(wasm.agreementDigest(agreement)) !== g.agreementDigest ||
    !wasm.verifyStandingGrant(encode(g), Buffer.from(grantSignature, 'hex'))
  )
    throw Error('Invalid grant')
  return { ...stem, frames }
}
async function insert(
  sql: postgres.Sql,
  storage: Storage,
  stem: ReturnType<typeof validateStem>,
  audio: Uint8Array,
  seeded: boolean,
) {
  const { grant: g, grantSignature, frames, title, artistName, agreement } = stem
  const id = randomUUID(),
    key = 'catalog/' + id + '.wav'
  await storage.put(key, audio)
  try {
    await sql`insert into catalog_stems(id,slot,title,artist_name,musician_key,payee_wallet,source_digest,frames,min_price_stroops,allowed_flags,use_code,valid_from,valid_until,agreement_text,agreement_digest,grant_signature,network_id,checkout_contract,object_key,seeded)
values(${id},${g.slot},${title},${artistName},${g.musician},${g.payee},${g.source},${frames},${g.minPrice},${g.allowedFlags},1,${g.validFrom},${g.validUntil},${agreement},${g.agreementDigest},${grantSignature},${networkId},${checkout},${key},${seeded})`
  } catch (error) {
    // Only remove our fresh upload after confirming that no commit references it.
    const linked = await sql`select 1 from catalog_stems where object_key=${key}`
    if (!linked.length) await storage.remove(key)
    throw error
  }
  return id
}
export async function seedDefaultStems(sql: postgres.Sql, storage: Storage) {
  await sql.file(fileURLToPath(new URL('./catalog-schema.sql', import.meta.url)))
  const seeds = submission.array().parse(JSON.parse(file('fixtures/catalog.json').toString()))
  for (const stem of seeds) {
    const found = await sql`select 1 from catalog_stems where grant_signature=${stem.grantSignature}`
    if (found.length) continue
    const audio = file('fixtures/audio/' + ['drums', 'bass', 'keys'][stem.grant.slot] + '.wav')
    try {
      await insert(sql, storage, validateStem(stem, audio), audio, true)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === '23505')) throw error
    }
  }
}
const uuid = z.uuid()
export function catalog(sql: postgres.Sql, storage: Storage, origin: string) {
  const app = new Hono()
  app.use('/api/v2/*', cors({ origin }), bodyLimit({ maxSize: 4 * 1024 * 1024 }))
  app.onError((e, c) =>
    c.json(
      { error: e instanceof z.ZodError ? 'Invalid input' : 'Service unavailable' },
      e instanceof z.ZodError ? 400 : 503,
    ),
  )
  app.get('/ready', async (c) => {
    await sql`select 1`
    return c.json({ ready: true })
  })
  app.get('/api/v2/capabilities', (c) =>
    c.json({
      network: 'testnet',
      profile,
      checkout,
      nativeSac,
      deploymentWasmHash,
      firstLedger,
      validatorsSha256,
      catalogReady: true,
    }),
  )
  app.get('/api/v2/trust', async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json({ policy: await livePolicy(), validators })
  })
  app.get('/api/v2/stems', async (c) =>
    c.json(
      await sql`select id,title,artist_name as "artistName",seeded,frames,agreement_text as agreement,grant_signature as "grantSignature",
 json_build_object('networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest) as "grant"
 from catalog_stems where checkout_contract=${checkout} and network_id=${networkId} and valid_from<=extract(epoch from now()) and valid_until>extract(epoch from now()) order by slot,created_at desc`,
    ),
  )
  app.get('/api/v2/stems/:id/audio', async (c) => {
    const id = uuid.parse(c.req.param('id'))
    const [row] =
      await sql`select object_key,source_digest from catalog_stems where id=${id} and checkout_contract=${checkout}`
    if (!row) return c.notFound()
    const audio = await storage.get(row.object_key)
    if (JSON.parse(wasm.importMono(audio)).digest !== row.source_digest) throw Error('Corrupt audio')
    return c.body(new Uint8Array(audio), 200, {
      'Content-Type': 'audio/wav',
      'Cache-Control': 'public, max-age=3600, immutable',
    })
  })
  app.post('/api/v2/stems', async (c) => {
    let stem, audio
    try {
      const data = await c.req.formData()
      const wav = data.get('audio')
      if (!(wav instanceof File)) throw Error()
      audio = new Uint8Array(await wav.arrayBuffer())
      stem = validateStem(JSON.parse(wasm.strictJson(Buffer.from(String(data.get('metadata'))))), audio)
      if (Number(stem.grant.validUntil) <= Date.now() / 1000) throw Error()
    } catch {
      return c.json({ error: 'Invalid WAV or standing grant' }, 400)
    }
    try {
      return c.json({ id: await insert(sql, storage, stem, audio, false) }, 201)
    } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === '23505')
        return c.json({ error: 'Already published' }, 409)
      throw e
    }
  })
  app.get('/api/v2/orders', async (c) => {
    const payer = wallet.parse(c.req.query('payer'))
    return c.json(
      await sql`select * from license_orders where payer_wallet=${payer} order by created_at desc`,
    )
  })
  app.post('/api/v2/orders', async (c) => {
    let p: Purchase, digest: string, txHash: string, stemIds: string[]
    try {
      const body = JSON.parse(wasm.strictJson(new Uint8Array(await c.req.arrayBuffer())))
      p = body.purchase
      digest = hex(wasm.orderDigest(encode(p)))
      txHash = hash.parse(body.txHash)
      stemIds = uuid.array().length(3).parse(body.stemIds)
    } catch {
      return c.json({ error: 'Invalid order' }, 400)
    }
    const rows = await sql`select id,grant_signature from catalog_stems where id in ${sql(stemIds)}`
    if (
      p.items.some((x, i) => !rows.some((r) => r.id === stemIds[i] && r.grant_signature === x.grantSignature))
    )
      return c.json({ error: 'Wrong stems' }, 400)
    const result = await lookup({ purchase: p, profile }, txHash, digest)
    if (result?.stage !== 'confirmed' || !result.ledger)
      return c.json({ error: 'Settlement unconfirmed' }, 409)
    const total = p.items.reduce((n, x) => n + BigInt(x.price), 0n).toString()
    // Campaign terms and buyer labels stay on the producer device.
    const saved =
      await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label)
values(${p.orderId},${p.payer},${digest},${txHash},${result.ledger},${'{' + stemIds.join(',') + '}'}::uuid[],${total},'')
on conflict(payer_wallet,order_id) do update set tx_hash=excluded.tx_hash where license_orders.tx_hash=excluded.tx_hash returning order_id`
    return saved.length ? c.json({ txHash, ledger: result.ledger }) : c.json({ error: 'Order conflict' }, 409)
  })
  return app
}
