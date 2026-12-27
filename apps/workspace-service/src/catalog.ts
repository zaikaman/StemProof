import { TESTNET_ASSETS, TESTNET_USDC, TESTNET_XLM } from '../../../packages/stellar/src/assets.ts'
import { StrKey } from '@stellar/stellar-sdk'
import { TESTNET_TRUST } from '../../../packages/stellar/src/identity.ts'
import { providers } from '../../receipt-service/src/config.ts'
import { logMetrics } from '../../receipt-service/src/logging.ts'
import { assertProfile, checkNetwork, rpcServer, type Profile } from '../../../packages/stellar/src/network.ts'
import { createHash } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import type postgres from 'postgres'
import { z } from 'zod'
import * as wasm from '../../../generated/stemproof.js'
import { DEPLOYMENTS, TESTNET as net } from '../../../packages/stellar/src/deployment.ts'
import { feePolicySummary } from '../../../packages/stellar/src/feePolicy.ts'
import { lookup } from '../../../packages/stellar/src/lookup.ts'
import { consumeVerifiedNonce, mountAuthNonceRoutes, type ChallengeScope } from './authNonce.ts'
import { mountPermissions } from './permissions.ts'
import { studioSync } from './studioSync.ts'
import { reviews } from './reviews.ts'
import { synthesizePreviewWav } from './previewAudio.ts'
import type { InlineGrantProof, Purchase } from '../../../packages/stellar/src/types.ts'
import { limits } from '../../../packages/protocolLimits.ts'
import { existingSettlement, insert, matchesSettlement, orderStems, recordSettlement } from './catalogRepository.ts'
import {
  checkOrderAgainstIntent,
  createIntentSchema,
  createOrGetIntent,
  formatIntent,
  markIntentVerified,
  reconcileExpiredIntent,
  transitionIntent,
  transitionIntentSchema,
  type CheckoutIntentRow,
} from './checkoutIntents.ts'
import { file, encode, hex, hash, label, shortText, decimal, wallet, authorization, InvalidReplacement,
  escapeLike, parseStemMetadata, normalizeMusicalKey, validateStem, validateRecording } from './catalogValidation.ts'
export { normalizeMusicalKey, validateStem, validateRecording } from './catalogValidation.ts'
export { applyMarketplaceSchema } from './catalogRepository.ts'
export { ensureCatalogSchema, arrangementSeeds, seedArrangementStems, seedRecordings, seedDefaultStems } from './catalogSeeds.ts'

export interface Storage {
  get(key: string): Promise<Uint8Array>
  put(key: string, bytes: Uint8Array | AsyncIterable<Uint8Array>): Promise<void>
  remove(key: string): Promise<void>
}
const validators = file('fixtures/trust/validators.toml').toString()
const validatorsSha256 = createHash('sha256').update(validators).digest('hex')
if (validatorsSha256 !== providers[net.network].validators) throw Error('Unapproved validator snapshot')
const { networkId, nativeSac } = net


async function livePolicy(net: Profile) {
  const {checkout,nativeSac,deploymentWasmHash,firstLedger,epoch:profile}=net
  const head = await checkNetwork(rpcServer(net), net, state => logMetrics(profile, {
    headLagMs: Math.max(0, Date.now() - Number(state.head.closeTime) * 1000),
    ttlMarginLedgers: state.ttlMarginLedgers,
  }))
  // Limit each portable policy to the same coverage span as the reviewed snapshot.
  const span = TESTNET_TRUST.ledgerWindow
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
    ...('multiAsset' in net ? { allowedAssets: TESTNET_ASSETS.map(a => a.contractId) } : {}),
    validatorFileSha256: validatorsSha256,
    issuedAt: String(Math.floor(Date.now() / 1000)),
    signers: [],
  }
  logMetrics(profile, { policyMarginLedgers: policy.lastLedger - head })
  return { ...policy, policyId: createHash('sha256').update(JSON.stringify(policy)).digest('hex') }
}
const uuid = z.uuid()
const MAX_AUDIO_CACHE_BYTES = 64 * 1024 * 1024

function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false
  const target = etag.replace(/^W\//, '')
  return header.split(',').some((part) => {
    const token = part.trim()
    return token === '*' || token.replace(/^W\//, '') === target
  })
}

const pageQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
})

const stemQuerySchema = z
  .strictObject({
    slot: z.enum(['0', '1', '2']).transform(Number).optional(),
    genre: shortText(40).optional(),
    asset: z.enum(['XLM', 'USDC']).optional(),
    bpmMin: z.coerce.number().int().min(40).max(240).optional(),
    bpmMax: z.coerce.number().int().min(40).max(240).optional(),
    key: shortText(32).optional(),
    priceMax: decimal.optional(),
    flags: z.coerce.number().int().min(0).max(255).optional(),
    payee: wallet.optional(),
    q: shortText(80).optional(),
    includeInactive: z.enum(['0', '1']).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
  })
  .refine(
    (v) => v.bpmMin === undefined || v.bpmMax === undefined || v.bpmMin <= v.bpmMax,
    'bpmMin must not exceed bpmMax',
  )

function parseOptionalPage(query: (k: string) => string | undefined, defaultLimit = 20) {
  const rawLimit = query('limit')
  const rawOffset = query('offset')
  if ((rawLimit === undefined || rawLimit === '') && (rawOffset === undefined || rawOffset === '')) {
    return null
  }
  const parsed = pageQuerySchema.parse({
    ...(rawLimit !== undefined && rawLimit !== '' ? { limit: rawLimit } : {}),
    ...(rawOffset !== undefined && rawOffset !== '' ? { offset: rawOffset } : {}),
  })
  return {
    limit: parsed.limit ?? defaultLimit,
    offset: parsed.offset ?? 0,
  }
}

function setPageHeaders(
  c: { header: (k: string, v: string) => void },
  total: number,
  offset: number,
  returned: number,
) {
  c.header('X-Total-Count', String(total))
  c.header('X-Has-More', offset + returned < total ? '1' : '0')
}

type RawStemRow = {
  id: string
  title: string
  artistName: string
  genre?: string | null
  bpm?: number | string | null
  musicalKey?: string | null
  energy?: number | string | null
  tags?: string[] | null
  seeded: boolean
  active?: boolean | null
  channels?: number
  frames: number
  agreement: string
  pq?: InlineGrantProof | null
  grantSignature: string
  replacesStemId?: string | null
  createdAt?: Date | string | null
  grant: {
    asset?: string
    payeeMuxId?: string
    pqKeyId?: string
    networkId: string
    checkout: string
    nativeSac: string
    slot: number | null
    musician: string
    payee: string
    source: string
    minPrice: string
    allowedFlags: number
    useCode: number
    validFrom: string
    validUntil: string
    agreementDigest: string
  }
}

function formatStemRow(row: RawStemRow) {
  const frames = Number(row.frames)
  return {
    id: row.id,
    title: row.title,
    artistName: row.artistName,
    genre: row.genre ?? 'Electronic',
    bpm: row.bpm === null || row.bpm === undefined ? null : Number(row.bpm),
    musicalKey: row.musicalKey ?? null,
    energy: row.energy === null || row.energy === undefined ? null : Number(row.energy),
    tags: Array.isArray(row.tags) ? row.tags : [],
    seeded: Boolean(row.seeded),
    active: row.active ?? true,
    frames,
    durationSeconds: Number((frames / 48000).toFixed(2)),
    agreement: row.agreement,
    grantSignature: row.grantSignature,
    ...(row.pq && { pq: row.pq }),
    replacesStemId: row.replacesStemId ?? null,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : typeof row.createdAt === 'string'
          ? row.createdAt
          : new Date(0).toISOString(),
    ...(row.grant.slot == null ? {channels:row.channels, grant: Object.fromEntries(Object.entries(row.grant).filter(([key])=>key!=='slot'))} : {grant:row.grant}),
  }
}

export function catalog(sql: postgres.Sql, storage: Storage, origin: string, deployment: Profile = net,
  runtime?: { signal: AbortSignal; agentCatalog: boolean }) {
  const {checkout,epoch:profile,firstLedger,deploymentWasmHash}=deployment
  assertProfile(deployment)
  const multi = deployment.family === 'arrangement'
  if (deployment.networkId !== networkId || deployment.nativeSac !== nativeSac || deployment.networkPassphrase !== net.networkPassphrase)
    throw Error('Unsupported network')
  const app = new Hono()
  app.use('/api/v2/*', async (c, next) => {
    await next()
    if (c.res.status === 401 || c.res.status === 403) logMetrics(profile, { accessDenials: 1 })
    if (c.req.path === '/api/v2/intents' && c.req.method === 'POST' && !c.res.ok)
      logMetrics(profile, { registrationFailures: 1 })
  })
  if (deployment.status === 'recovery-only') {
    app.use('/api/v2/*', async (c, next) => {
      const recovery = /^\/api\/v2\/(auth\/nonce|orders(?:\/recover)?|stems\/[a-f0-9-]{36}\/original)$/.test(c.req.path)
      const replay = c.req.method === 'GET' && /^\/api\/v2\/stems(?:\/[a-f0-9-]{36}\/preview)?$/.test(c.req.path)
      return recovery || replay ? next() : c.notFound()
    })
  }
  app.use('/api/v2/*', cors({ origin, exposeHeaders: ['X-Total-Count', 'X-Has-More'] }))
  const uploadLimit = bodyLimit({
    maxSize: 24 * 1024 * 1024,
    onError: (c) => c.json({ error: 'Upload exceeds 24 MiB' }, 413),
  })
  const recoveryLimit = bodyLimit({
    maxSize: limits.proof + 512 * 1024,
    onError: (c) => c.json({ error: 'Recovery payload exceeds limit' }, 413),
  })
  const scope: ChallengeScope = { origin, networkId, epoch: profile }
  app.use('/api/v2/reviews/:token/*', bodyLimit({ maxSize: 16 * 1024 }))
  app.use('/api/v2/reviews/list', bodyLimit({ maxSize: 4 * 1024 }))
  app.use('/api/v2/stems/:id/original', bodyLimit({ maxSize: 4 * 1024 }))
  app.route('/api/v2/sync', studioSync(sql, storage, scope))
  app.route('/api/v2/reviews', reviews(sql, storage, scope))
  const requestLimit = bodyLimit({
    maxSize: 4 * 1024 * 1024,
    onError: (c) => c.json({ error: 'Payload exceeds 4 MiB' }, 413),
  })
  app.use('/api/v2/*', (c, next) =>
    c.req.path === '/api/v2/stems' && c.req.method === 'POST'
      ? uploadLimit(c, next)
      : c.req.path === '/api/v2/orders/recover' && c.req.method === 'POST'
        ? recoveryLimit(c, next)
        : requestLimit(c, next), compress())
  app.onError((e, c) =>
    c.json(
      { error: e instanceof z.ZodError ? 'Invalid input' : 'Service unavailable' },
      e instanceof z.ZodError ? 400 : 503,
    ),
  )

  const assets = 'multiAsset' in deployment
  const allowedAssets = assets ? TESTNET_ASSETS.filter(a =>
    'allowedAssets' in deployment && deployment.allowedAssets.some(id => id === a.contractId)) : [TESTNET_XLM]
  const usdc = allowedAssets.some(a => a.contractId === TESTNET_USDC.contractId)
  const smartAccounts = 'smartAccountPayer' in deployment && deployment.smartAccountPayer
  const feePolicy = feePolicySummary(deployment.network)
  const capabilities = {
    allowedAssets: allowedAssets.map(a => ({ ...a, assetKind: a === TESTNET_XLM ? 'native' : 'credit' })),
    networkId, origin, activeEpoch: profile, checkoutContract: checkout, wasmHash: deploymentWasmHash,
    recoveryEpochs: DEPLOYMENTS.filter(p => p.family === deployment.family && p.status === 'recovery-only').map(p => p.epoch),
    features: {
      pqHybrid: 'pqHybrid' in deployment && deployment.pqHybrid,
      usdcSettlement: usdc, muxedWPayees: assets, smartAccounts,
      agentX402: smartAccounts && !!runtime?.agentCatalog,
      confidentialOffers: 'confidential' in deployment && deployment.confidential && deployment.confidentialAssets.includes(deployment.assetContract),
      zkCompliance: 'zkCompliance' in deployment && deployment.zkCompliance && !!deployment.zkVkHash,
      fleetUpgrade: 'upgradeable' in deployment && deployment.upgradeable,
    },
    feePolicy: { ...feePolicy, maxOrderTotalByAsset: Object.fromEntries(allowedAssets.map(a =>
      [a.contractId, feePolicy.maxGrossDebitStroops])) },
    limits,
    network: deployment.network,
    profile,
    checkout,
    nativeSac,
    deploymentWasmHash,
    firstLedger,
    validatorsSha256,
    maxDurationSeconds: 120,
    catalogReady: true,
    ...(multi ? {manifestVersion:deployment.manifestVersion, maxLicenses:deployment.maxLicenses} : {}),
    auditionPreviews: true,
  }

  let trustCache: { expiresAt: number; value: Awaited<ReturnType<typeof livePolicy>> } | undefined
  let trustInFlight: Promise<Awaited<ReturnType<typeof livePolicy>>> | undefined
  async function cachedPolicy() {
    const now = Date.now()
    if (trustCache && now < trustCache.expiresAt) return trustCache.value
    if (!trustInFlight) {
      trustInFlight = livePolicy(deployment)
        .then((value) => {
          trustCache = { expiresAt: Date.now() + 3000, value }
          return value
        })
        .finally(() => {
          trustInFlight = undefined
        })
    }
    return trustInFlight
  }

  let stemsCache: { expiresAt: number; json: string; etag: string } | undefined
  let stemsInFlight: Promise<{ json: string; etag: string }> | undefined
  async function queryStemsCached() {
    const now = Date.now()
    if (stemsCache && now < stemsCache.expiresAt) return stemsCache
    if (!stemsInFlight) {
      stemsInFlight = (async () => {
        const fetchedAt = Date.now()
        const rawRows = await sql<RawStemRow[]>`select id,title,artist_name as "artistName",genre,bpm,musical_key as "musicalKey",energy,tags,seeded,active,frames,agreement_text as agreement,grant_signature as "grantSignature",pq_proof as pq,replaces_stem_id as "replacesStemId",created_at as "createdAt",
 channels, json_strip_nulls(json_build_object('asset',case when deployment_epoch=${profile} and ${assets}::boolean then settlement_asset end,'payeeMuxId',payee_mux_id,'pqKeyId',pq_key_id,'networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest)) as "grant"
 from catalog_stems where checkout_contract=${checkout} and network_id=${networkId} and active = true and valid_from<=extract(epoch from now()) and valid_until>extract(epoch from now()) order by slot,created_at desc,id`
        const rows = rawRows.map(formatStemRow)
        const json = JSON.stringify(rows)
        const etag = '"' + createHash('sha256').update(json).digest('hex').slice(0, 32) + '"'
        let ttl = 3000
        const nowSec = fetchedAt / 1000
        for (const r of rows) {
          const until = Number(r.grant.validUntil ?? Infinity)
          const remainingMs = (until - nowSec) * 1000
          if (remainingMs > 0 && remainingMs < ttl) ttl = Math.max(0, Math.floor(remainingMs))
        }
        const entry = { expiresAt: fetchedAt + ttl, json, etag }
        if (ttl > 0) stemsCache = entry
        return entry
      })().finally(() => {
        stemsInFlight = undefined
      })
    }
    return stemsInFlight
  }

  type AudioEntry = { bytes: Uint8Array; etag: string }
  const audioCache = new Map<string, AudioEntry>()
  const audioInFlight = new Map<string, Promise<AudioEntry | null>>()
  let audioCacheBytes = 0

  function putAudioCache(id: string, entry: AudioEntry) {
    if (entry.bytes.byteLength > MAX_AUDIO_CACHE_BYTES) return
    const prev = audioCache.get(id)
    if (prev) {
      audioCacheBytes -= prev.bytes.byteLength
      audioCache.delete(id)
    }
    while (audioCacheBytes + entry.bytes.byteLength > MAX_AUDIO_CACHE_BYTES && audioCache.size > 0) {
      const oldestKey = audioCache.keys().next().value
      if (oldestKey === undefined) break
      const oldest = audioCache.get(oldestKey)!
      audioCacheBytes -= oldest.bytes.byteLength
      audioCache.delete(oldestKey)
    }
    audioCache.set(id, entry)
    audioCacheBytes += entry.bytes.byteLength
  }

  async function loadAudioCached(id: string): Promise<AudioEntry | null> {
    const cached = audioCache.get(id)
    if (cached) {
      audioCache.delete(id)
      audioCache.set(id, cached)
      return cached
    }
    let pending = audioInFlight.get(id)
    if (!pending) {
      pending = (async () => {
        const [row] =
          await sql`select id,object_key,source_digest,preview_object_key,preview_sha256 from catalog_stems
            where id=${id} and checkout_contract=${checkout} and network_id=${networkId}`
        if (!row) return null
        const key = 'previews/' + row.id + '.wav'
        let audio: Uint8Array
        let checksum: string
        if (!row.preview_sha256) {
          // Populate pre-existing listings on first audition without serving the private object.
          const original = await storage.get(row.object_key)
          if (JSON.parse(wasm.importRecording(original)).digest !== row.source_digest) throw Error('Corrupt audio')
          audio = synthesizePreviewWav(original)
          checksum = createHash('sha256').update(audio).digest('hex')
          await storage.put(key, audio)
          await sql`update catalog_stems set preview_object_key=${key}, preview_sha256=${checksum} where id=${row.id}`
        } else {
          if (row.preview_object_key !== key) throw Error('Invalid preview key')
          audio = await storage.get(key)
          checksum = createHash('sha256').update(audio).digest('hex')
          if (checksum !== row.preview_sha256) throw Error('Corrupt preview')
        }
        const entry: AudioEntry = { bytes: audio, etag: '"' + checksum + '"' }
        putAudioCache(id, entry)
        return entry
      })().finally(() => {
        audioInFlight.delete(id)
      })
      audioInFlight.set(id, pending)
    }
    return pending
  }

  app.get('/ready', async (c) => {
    await sql`select 1`
    return c.json({ ready: true })
  })
  mountAuthNonceRoutes(app, sql, scope)
  if (deployment.privateOffers) mountPermissions(app, sql, deployment, scope)
  app.get('/api/v2/capabilities', async (c) => {
    c.header('Cache-Control', 'no-store')
    const running = !runtime?.signal.aborted
    const policy = runtime && running ? await cachedPolicy().catch(() => null) : null
    return c.json({
      ...capabilities,
      readiness: { read: true, publish: running, checkout: running && (!runtime || !!policy), recovery: running },
      policyFingerprint: policy && {
        policyId: policy.policyId, policySha256: createHash('sha256').update(JSON.stringify(policy)).digest('hex'),
        validatorSha256: validatorsSha256, firstLedger, lastLedger: policy.lastLedger,
      },
    })
  })
  app.get('/api/v2/trust', async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json({ policy: await cachedPolicy(), validators })
  })
  app.get('/api/v2/stems', async (c) => {
    const rawQuery: Record<string, string> = {}
    for (const key of ['slot', 'genre', 'asset', 'bpmMin', 'bpmMax', 'key', 'priceMax', 'flags', 'payee', 'q', 'includeInactive', 'limit', 'offset']) {
      const val = c.req.query(key)
      if (val !== undefined && val !== '') rawQuery[key] = val
    }
    if (Object.keys(rawQuery).length === 0 && c.req.query('checkout') !== '1') {
      const entry = await queryStemsCached()
      c.header('ETag', entry.etag)
      c.header('Cache-Control', 'no-cache')
      if (etagMatches(c.req.header('if-none-match'), entry.etag)) return c.body(null, 304)
      return c.body(entry.json, 200, { 'Content-Type': 'application/json' })
    }

    const parsed = (multi ? stemQuerySchema.safeExtend({flags:z.coerce.number().int().min(0).max(1023).optional()}) : stemQuerySchema).parse(rawQuery)
    const includeInactive = parsed.includeInactive === '1' && Boolean(parsed.payee)
    const normalizedKey = parsed.key ? (normalizeMusicalKey(parsed.key) ?? parsed.key) : null
    const assetContract = parsed.asset === 'USDC' ? TESTNET_USDC.contractId : parsed.asset === 'XLM' ? nativeSac : null
    const qPattern = parsed.q ? `%${escapeLike(parsed.q)}%` : null
    const hasPaging = parsed.limit !== undefined || parsed.offset !== undefined

    if (hasPaging) {
      const limit = parsed.limit ?? 12
      const offset = parsed.offset ?? 0
      const [countRow] = await sql<{ total: number }[]>`
        select count(*)::int as total
        from catalog_stems
        where checkout_contract=${checkout}
          and network_id=${networkId}
          and valid_from<=extract(epoch from now())
          and valid_until>extract(epoch from now())
          and (${includeInactive}::boolean or active = true)
          and (${parsed.slot ?? null}::smallint is null or slot = ${parsed.slot ?? null}::smallint)
          and (${parsed.genre ?? null}::text is null or lower(genre) = lower(${parsed.genre ?? null}::text))
          and (${assetContract}::text is null or coalesce(settlement_asset, ${nativeSac}) = ${assetContract}::text)
          and (${parsed.bpmMin ?? null}::smallint is null or bpm >= ${parsed.bpmMin ?? null}::smallint)
          and (${parsed.bpmMax ?? null}::smallint is null or bpm <= ${parsed.bpmMax ?? null}::smallint)
          and (${normalizedKey}::text is null or lower(musical_key) = lower(${normalizedKey}::text))
          and (${parsed.priceMax ?? null}::numeric is null or min_price_stroops <= ${parsed.priceMax ?? null}::numeric)
          and (${parsed.flags ?? null}::integer is null or (allowed_flags & ${parsed.flags ?? null}::integer) = ${parsed.flags ?? null}::integer)
          and (${parsed.payee ?? null}::text is null or payee_wallet = ${parsed.payee ?? null}::text)
          and (${qPattern}::text is null or title ilike ${qPattern}::text or artist_name ilike ${qPattern}::text or genre ilike ${qPattern}::text or exists (select 1 from unnest(tags) as t where t ilike ${qPattern}::text))
      `
      const rawRows = await sql<RawStemRow[]>`
        select id,title,artist_name as "artistName",genre,bpm,musical_key as "musicalKey",energy,tags,seeded,active,frames,agreement_text as agreement,grant_signature as "grantSignature",pq_proof as pq,replaces_stem_id as "replacesStemId",created_at as "createdAt",
          channels, json_strip_nulls(json_build_object('asset',case when deployment_epoch=${profile} and ${assets}::boolean then settlement_asset end,'payeeMuxId',payee_mux_id,'pqKeyId',pq_key_id,'networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest)) as "grant"
        from catalog_stems
        where checkout_contract=${checkout}
          and network_id=${networkId}
          and valid_from<=extract(epoch from now())
          and valid_until>extract(epoch from now())
          and (${includeInactive}::boolean or active = true)
          and (${parsed.slot ?? null}::smallint is null or slot = ${parsed.slot ?? null}::smallint)
          and (${parsed.genre ?? null}::text is null or lower(genre) = lower(${parsed.genre ?? null}::text))
          and (${assetContract}::text is null or coalesce(settlement_asset, ${nativeSac}) = ${assetContract}::text)
          and (${parsed.bpmMin ?? null}::smallint is null or bpm >= ${parsed.bpmMin ?? null}::smallint)
          and (${parsed.bpmMax ?? null}::smallint is null or bpm <= ${parsed.bpmMax ?? null}::smallint)
          and (${normalizedKey}::text is null or lower(musical_key) = lower(${normalizedKey}::text))
          and (${parsed.priceMax ?? null}::numeric is null or min_price_stroops <= ${parsed.priceMax ?? null}::numeric)
          and (${parsed.flags ?? null}::integer is null or (allowed_flags & ${parsed.flags ?? null}::integer) = ${parsed.flags ?? null}::integer)
          and (${parsed.payee ?? null}::text is null or payee_wallet = ${parsed.payee ?? null}::text)
          and (${qPattern}::text is null or title ilike ${qPattern}::text or artist_name ilike ${qPattern}::text or genre ilike ${qPattern}::text or exists (select 1 from unnest(tags) as t where t ilike ${qPattern}::text))
        order by slot,created_at desc,id
        limit ${limit} offset ${offset}
      `
      setPageHeaders(c, Number(countRow?.total ?? 0), offset, rawRows.length)
      c.header('Cache-Control', 'public, max-age=3')
      return c.json(rawRows.map(formatStemRow))
    }

    const rawRows = await sql<RawStemRow[]>`
      select id,title,artist_name as "artistName",genre,bpm,musical_key as "musicalKey",energy,tags,seeded,active,frames,agreement_text as agreement,grant_signature as "grantSignature",pq_proof as pq,replaces_stem_id as "replacesStemId",created_at as "createdAt",
        channels, json_strip_nulls(json_build_object('asset',case when deployment_epoch=${profile} and ${assets}::boolean then settlement_asset end,'payeeMuxId',payee_mux_id,'pqKeyId',pq_key_id,'networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest)) as "grant"
      from catalog_stems
      where checkout_contract=${checkout}
        and network_id=${networkId}
        and valid_from<=extract(epoch from now())
        and valid_until>extract(epoch from now())
        and (${includeInactive}::boolean or active = true)
        and (${parsed.slot ?? null}::smallint is null or slot = ${parsed.slot ?? null}::smallint)
        and (${parsed.genre ?? null}::text is null or lower(genre) = lower(${parsed.genre ?? null}::text))
        and (${assetContract}::text is null or coalesce(settlement_asset, ${nativeSac}) = ${assetContract}::text)
        and (${parsed.bpmMin ?? null}::smallint is null or bpm >= ${parsed.bpmMin ?? null}::smallint)
        and (${parsed.bpmMax ?? null}::smallint is null or bpm <= ${parsed.bpmMax ?? null}::smallint)
        and (${normalizedKey}::text is null or lower(musical_key) = lower(${normalizedKey}::text))
        and (${parsed.priceMax ?? null}::numeric is null or min_price_stroops <= ${parsed.priceMax ?? null}::numeric)
        and (${parsed.flags ?? null}::integer is null or (allowed_flags & ${parsed.flags ?? null}::integer) = ${parsed.flags ?? null}::integer)
        and (${parsed.payee ?? null}::text is null or payee_wallet = ${parsed.payee ?? null}::text)
        and (${qPattern}::text is null or title ilike ${qPattern}::text or artist_name ilike ${qPattern}::text or genre ilike ${qPattern}::text or exists (select 1 from unnest(tags) as t where t ilike ${qPattern}::text))
      order by slot,created_at desc,id
    `
    c.header('Cache-Control', 'public, max-age=3')
    return c.json(rawRows.map(formatStemRow))
  })
  const operator=(account:string)=>process.env.REPORT_OPERATORS?.split(',').map(x=>x.trim()).includes(account)
  const reportQuery = authorization.extend({
    wallet,
    limit: z.int().min(1).max(100).optional(),
    offset: z.int().min(0).max(1_000_000).optional(),
  })
  app.post('/api/v2/reports',async c=>{
    const { limit: take, offset: skip, ...proof } = reportQuery.parse(await c.req.json().catch(() => null))
    if(!await consumeVerifiedNonce(sql,{...proof,action:'list_reports',resourceId:proof.wallet},scope))return c.json({error:'Unauthorized'},403)
    if (take !== undefined || skip !== undefined) {
      const limit = take ?? 10
      const offset = skip ?? 0
      const [countRow] = await sql<{ total: number }[]>`select count(*)::int as total
        from recording_reports r join catalog_stems s on s.id=r.stem_id
        where r.reporter_wallet=${proof.wallet} and s.checkout_contract=${checkout} and s.network_id=${networkId}`
      const reports = await sql`select r.id,s.title,r.stem_id,r.submitted_at,r.reviewed_at,r.resolution
        from recording_reports r join catalog_stems s on s.id=r.stem_id
        where r.reporter_wallet=${proof.wallet} and s.checkout_contract=${checkout} and s.network_id=${networkId}
        order by r.submitted_at desc,r.id limit ${limit} offset ${offset}`
      setPageHeaders(c, Number(countRow?.total ?? 0), offset, reports.length)
      return c.json({reports,operator:!!operator(proof.wallet)})
    }
    const reports=await sql`select r.id,s.title,r.stem_id,r.submitted_at,r.reviewed_at,r.resolution
      from recording_reports r join catalog_stems s on s.id=r.stem_id
      where r.reporter_wallet=${proof.wallet} and s.checkout_contract=${checkout} and s.network_id=${networkId}
      order by r.submitted_at desc,r.id`
    return c.json({reports,operator:!!operator(proof.wallet)})
  })
  app.post('/api/v2/reports/queue',async c=>{
    const { limit: take, offset: skip, ...proof } = reportQuery.parse(await c.req.json().catch(() => null))
    if(!operator(proof.wallet)||!await consumeVerifiedNonce(sql,{...proof,action:'review_reports',resourceId:proof.wallet},scope))return c.json({error:'Unauthorized'},403)
    if (take !== undefined || skip !== undefined) {
      const limit = take ?? 10
      const offset = skip ?? 0
      const [countRow] = await sql<{ total: number }[]>`select count(*)::int as total
        from recording_reports r join catalog_stems s on s.id=r.stem_id
        where r.reviewed_at is null and s.checkout_contract=${checkout} and s.network_id=${networkId}`
      const rows = await sql`select r.id,s.title,r.stem_id,r.submitted_at,r.statement,r.reporter_wallet
        from recording_reports r join catalog_stems s on s.id=r.stem_id
        where r.reviewed_at is null and s.checkout_contract=${checkout} and s.network_id=${networkId}
        order by r.submitted_at,r.id limit ${limit} offset ${offset}`
      setPageHeaders(c, Number(countRow?.total ?? 0), offset, rows.length)
      return c.json(rows)
    }
    return c.json(await sql`select r.id,s.title,r.stem_id,r.submitted_at,r.statement,r.reporter_wallet
      from recording_reports r join catalog_stems s on s.id=r.stem_id
      where r.reviewed_at is null and s.checkout_contract=${checkout} and s.network_id=${networkId}
      order by r.submitted_at,r.id`)
  })
  app.post('/api/v2/reports/:id/close',async c=>{
    const id=uuid.parse(c.req.param('id'))
    const {resolution,internal,...proof}=authorization.extend({wallet,resolution:shortText(1500),internal:shortText(1500)}).parse(await c.req.json().catch(()=>null))
    const resourceId=id+'/'+createHash('sha256').update(JSON.stringify([resolution,internal])).digest('hex')
    if(!operator(proof.wallet)||!await consumeVerifiedNonce(sql,{...proof,action:'close_report',resourceId},scope))return c.json({error:'Unauthorized'},403)
    const [closed]=await sql`update recording_reports r set reviewed_at=now(),reviewed_by=${proof.wallet},resolution=${resolution},internal_note=${internal}
      from catalog_stems s where r.id=${id} and r.reviewed_at is null and r.stem_id=s.id
      and s.checkout_contract=${checkout} and s.network_id=${networkId} returning r.id`
    return closed?c.json(closed):c.json({error:'Unavailable or already reviewed'},409)
  })
  app.post('/api/v2/stems/:id/report', async c => {
    const id = uuid.parse(c.req.param('id'))
    const { statement, ...proof } = authorization.extend({ wallet, statement: shortText(1500) })
      .parse(await c.req.json().catch(() => null))
    const resourceId = id + '/' + createHash('sha256').update(statement).digest('hex')
    if (!await consumeVerifiedNonce(sql, { ...proof, action: 'report_recording', resourceId }, scope))
      return c.json({ error: 'Invalid authorization' }, 403)
    const [row] = await sql`insert into recording_reports(stem_id,reporter_wallet,statement)
      select id,${proof.wallet},${statement} from catalog_stems
      where id=${id} and checkout_contract=${checkout} and network_id=${networkId}
      on conflict do nothing returning id`
    return row ? c.json(row, 201) : c.json({ error: 'Unavailable recording or existing report' }, 409)
  })
  app.post('/api/v2/stems/:id/unlist', async c => {
    const id = uuid.parse(c.req.param('id'))
    const input = authorization.extend({ wallet }).parse(await c.req.json().catch(() => null))
    if (!await consumeVerifiedNonce(sql, { ...input, action: 'unlist_stem', resourceId: id }, scope))
      return c.json({ error: 'Invalid authorization' }, 403)
    const changed = await sql`update catalog_stems set active=false, unlisted_at=now()
      where id=${id} and active and (payee_wallet=${input.wallet} or (payee_kind='muxed_w' and musician_key=${Buffer.from(StrKey.decodeEd25519PublicKey(input.wallet)).toString('hex')}))
      and checkout_contract=${checkout} and network_id=${networkId} returning id`
    if (!changed.length) return c.json({ error: 'Not an active listing for this wallet' }, 403)
    stemsCache = undefined
    return c.json({ id, active: false })
  })

  app.put('/api/v2/musicians/:wallet', async c => {
    const account = wallet.parse(c.req.param('wallet'))
    const { displayName, bio, genres, ...proof } = authorization.extend({
      displayName: label, bio: z.string().trim().max(500).regex(/^\P{Cc}*$/u),
      genres: z.array(shortText(40)).max(8),
    }).parse(await c.req.json().catch(() => null))
    if (!await consumeVerifiedNonce(sql, { ...proof, wallet: account, action: 'update_profile', resourceId: account }, scope))
      return c.json({ error: 'Invalid authorization' }, 403)
    await sql`insert into musician_profiles(wallet,display_name,bio,genres)
      values(${account},${displayName},${bio},${genres}::text[])
      on conflict(wallet) do update set display_name=excluded.display_name,bio=excluded.bio,
        genres=excluded.genres,updated_at=now()`
    return c.json({ wallet: account, displayName, bio, genres })
  })

  async function musician(targetWallet: string, all: boolean) {
    const [profileRow] = await sql<{
      wallet: string
      displayName: string
      bio: string
      genres: string[]
      updatedAt: Date | string
    }[]>`
      select wallet, display_name as "displayName", bio, genres, updated_at as "updatedAt"
      from musician_profiles
      where wallet = ${targetWallet}
    `
    const owner = Buffer.from(StrKey.decodeEd25519PublicKey(targetWallet)).toString('hex')
    const rawStems = await sql<RawStemRow[]>`
      select id,title,artist_name as "artistName",genre,bpm,musical_key as "musicalKey",energy,tags,seeded,active,frames,agreement_text as agreement,grant_signature as "grantSignature",pq_proof as pq,replaces_stem_id as "replacesStemId",created_at as "createdAt",
        channels, json_strip_nulls(json_build_object('asset',case when deployment_epoch=${profile} and ${assets}::boolean then settlement_asset end,'payeeMuxId',payee_mux_id,'pqKeyId',pq_key_id,'networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest)) as "grant"
      from catalog_stems
      where checkout_contract=${checkout}
        and network_id=${networkId}
        and (payee_wallet=${targetWallet} or (payee_kind='muxed_w' and musician_key=${owner}))
        and (${all}::boolean or (active = true
          and valid_from<=extract(epoch from now())
          and valid_until>extract(epoch from now())))
      order by created_at desc,id
    `
    const stems = rawStems.map(formatStemRow)
    const genres = profileRow
      ? profileRow.genres
      : Array.from(new Set(stems.map((s) => s.genre).filter(Boolean)))
    return {
      exists: Boolean(profileRow || stems.length),
      profile: {
        wallet: targetWallet,
        displayName: profileRow?.displayName ?? stems[0]?.artistName ?? 'Musician',
        bio: profileRow?.bio ?? '',
        genres,
        updatedAt: profileRow?.updatedAt
          ? profileRow.updatedAt instanceof Date
            ? profileRow.updatedAt.toISOString()
            : String(profileRow.updatedAt)
          : null,
      },
      stems,
    }
  }

  app.get('/api/v2/musicians/:wallet', async (c) => {
    const targetWallet = wallet.parse(c.req.param('wallet'))
    const page = parseOptionalPage((k) => c.req.query(k), 12)
    const { profile, stems, exists } = await musician(targetWallet, false)
    if (!exists) return c.json({ error: 'Musician not found' }, 404)
    const ownerKey = Buffer.from(StrKey.decodeEd25519PublicKey(targetWallet)).toString('hex')
    const [salesAgg] = await sql<{ count: number }[]>`
      select count(*)::int as count from license_orders o
      join catalog_stems s on s.id = any(o.stem_ids)
      where (s.payee_wallet = ${targetWallet} or (s.payee_kind = 'muxed_w' and s.musician_key = ${ownerKey})) and o.payer_wallet <> ${targetWallet}
      and s.network_id=${networkId} and s.checkout_contract=${checkout} and o.checkout_contract=${checkout}
    `
    const pagedStems = page ? stems.slice(page.offset, page.offset + page.limit) : stems
    if (page) setPageHeaders(c, stems.length, page.offset, pagedStems.length)
    c.header('Cache-Control', 'no-store')
    return c.json({
      profile, stems: pagedStems,
      stats: {
        activeCount: stems.length,
        totalSalesCount: Number(salesAgg?.count ?? 0),
      },
    })
  })
  app.get('/api/v2/musicians/:wallet/dashboard', async c => {
    const account = wallet.parse(c.req.param('wallet'))
    const listingsPage = parseOptionalPage((k) => c.req.query(k === 'limit' ? 'listingsLimit' : 'listingsOffset'), 10)
    const salesPage = parseOptionalPage((k) => c.req.query(k === 'limit' ? 'salesLimit' : 'salesOffset'), 10)
    const { profile, stems } = await musician(account, true)
    const sales = await sql<{ asset: string, payeeMuxId?: string | null, stemId: string, priceStroops: string, txHash: string, ledger: number,
      orderId: string, stemTitle: string, buyerWallet: string, createdAt: Date }[]>`
      select o.order_id as "orderId", o.tx_hash as "txHash", o.ledger, s.id as "stemId",
        coalesce(o.settlement_asset,${nativeSac}) as asset, p->>'payeeMuxId' as "payeeMuxId",
        s.title as "stemTitle", p->>'priceStroops' as "priceStroops",
        o.payer_wallet as "buyerWallet", o.created_at as "createdAt"
      from license_orders o cross join lateral jsonb_array_elements(o.item_payouts) p
      join catalog_stems s on s.id=(p->>'stemId')::uuid
      where (s.payee_wallet=${account} or (s.payee_kind='muxed_w' and s.musician_key=${Buffer.from(StrKey.decodeEd25519PublicKey(account)).toString('hex')})) and p->>'payee'=s.payee_wallet and o.payer_wallet<>${account}
        and s.network_id=${networkId}
        and s.checkout_contract=${checkout}
        and o.checkout_contract=${checkout}
        and (p->>'priceStroops')::numeric > 0
      order by o.ledger desc, o.created_at desc, o.order_id, s.slot, s.id`
    type AssetCode = 'XLM' | 'USDC'
    const earned: Record<AssetCode, bigint> = { XLM: 0n, USDC: 0n }
    const totals = new Map<string, { count: number, salesByAsset: Record<AssetCode, number>, earnedByAsset: Record<AssetCode, bigint> }>()
    for (const sale of sales) {
      if (sale.asset !== nativeSac && sale.asset !== TESTNET_USDC.contractId) throw Error('Unknown settlement asset')
      const symbol: AssetCode = sale.asset === nativeSac ? 'XLM' : 'USDC'
      const amount = BigInt(sale.priceStroops)
      const tally = totals.get(sale.stemId) ?? { count: 0, salesByAsset: { XLM: 0, USDC: 0 }, earnedByAsset: { XLM: 0n, USDC: 0n } }
      tally.count++
      tally.salesByAsset[symbol]++
      tally.earnedByAsset[symbol] += amount
      earned[symbol] += amount
      totals.set(sale.stemId, tally)
    }
    const listings = stems.map(stem => {
      const tally = totals.get(stem.id)
      const asset: AssetCode = stem.grant.asset === TESTNET_USDC.contractId ? 'USDC' : 'XLM'
      return {
        ...stem,
        salesCount: tally?.count ?? 0,
        earnedStroops: String(tally?.earnedByAsset[asset] ?? 0n),
        earnedByAsset: {
          XLM: String(tally?.earnedByAsset.XLM ?? 0n),
          USDC: String(tally?.earnedByAsset.USDC ?? 0n),
        },
      }
    })
    const rankByAsset = (symbol: AssetCode) =>
      listings
        .filter(s => (totals.get(s.id)?.salesByAsset[symbol] ?? 0) > 0)
        .map(s => {
          const tally = totals.get(s.id)!
          return {
            ...s,
            asset: symbol,
            salesCount: tally.salesByAsset[symbol],
            earnedStroops: String(tally.earnedByAsset[symbol]),
          }
        })
        .sort((a, b) => {
          const aEarned = BigInt(a.earnedStroops)
          const bEarned = BigInt(b.earnedStroops)
          if (aEarned !== bEarned) return aEarned > bEarned ? -1 : 1
          if (b.salesCount !== a.salesCount) return b.salesCount - a.salesCount
          return a.title.localeCompare(b.title, 'en') || a.id.localeCompare(b.id, 'en')
        })
        .slice(0, 3)
    const bestSellersByAsset = {
      XLM: rankByAsset('XLM'),
      USDC: rankByAsset('USDC'),
    }
    const pagedListings = listingsPage ? listings.slice(listingsPage.offset, listingsPage.offset + listingsPage.limit) : listings
    const pagedSales = salesPage ? sales.slice(salesPage.offset, salesPage.offset + salesPage.limit) : sales
    c.header('Cache-Control', 'no-store')
    return c.json({
      wallet: account,
      profile,
      listings: pagedListings,
      bestSellers: bestSellersByAsset.XLM,
      bestSellersByAsset,
      sales: pagedSales,
      totalListingsCount: listings.length,
      totalEarnedStroops: earned.XLM.toString(),
      totalsByAsset: { XLM: String(earned.XLM), USDC: String(earned.USDC) },
      totalSalesCount: sales.length,
    })
  })

  const access = z.discriminatedUnion('mode', [
    authorization.extend({ mode: z.literal('publisher'), wallet }),
    authorization.extend({ mode: z.literal('buyer'), payer: wallet, orderId: hash }),
  ])
  app.post('/api/v2/stems/:id/original', async c => {
    c.header('Cache-Control', 'private, no-store')
    const denied = () => c.json({ error: 'Original access denied' }, 403)
    const parsed = access.safeParse(await c.req.json().catch(() => null))
    const id = c.req.param('id')
    if (!parsed.success || !uuid.safeParse(id).success) return denied()
    const auth = parsed.data
    const account = auth.mode === 'buyer' ? auth.payer : auth.wallet
    if (!await consumeVerifiedNonce(sql, {
      action: 'download_original', resourceId: id, wallet: account,
      nonceId: auth.nonceId, signature: auth.signature,
    }, scope)) return denied()
    const [row] = await sql`select id,object_key,payee_wallet,source_digest,musician_key,payee_kind from catalog_stems
      where id=${id} and checkout_contract=${checkout} and network_id=${networkId}`
    if (!row) return denied()
    if (auth.mode === 'publisher') {
      if (account !== row.payee_wallet && !(row.payee_kind === 'muxed_w' && row.musician_key === Buffer.from(StrKey.decodeEd25519PublicKey(account)).toString('hex'))) return denied()
    } else {
      // Only the RPC-verified order writer populates this table. Unlisting does not revoke a sale.
      const [paid] = await sql`select 1 from license_orders where payer_wallet=${account}
        and order_id=${auth.orderId} and ledger > 0 and ${id}::uuid = any(stem_ids)`
      if (!paid) return denied()
    }
    if (row.object_key !== 'catalog/' + row.id + '.wav') throw Error('Invalid source key')
    const bytes = await storage.get(row.object_key)
    if (JSON.parse(wasm.importRecording(bytes)).digest !== row.source_digest) throw Error('Corrupt audio')
    return c.body(new Uint8Array(bytes), 200, { 'Content-Type': 'audio/wav' })
  })
  app.get('/api/v2/stems/:id/:variant{preview|audio}', async (c) => {
    const id = uuid.parse(c.req.param('id'))
    const entry = await loadAudioCached(id)
    if (!entry) return c.notFound()
    c.header('ETag', entry.etag)
    c.header('Cache-Control', 'public, max-age=31536000, immutable')
    if (etagMatches(c.req.header('if-none-match'), entry.etag)) return c.body(null, 304)
    return c.body(new Uint8Array(entry.bytes), 200, {
      'Content-Type': 'audio/wav',
      'Content-Length': String(entry.bytes.byteLength),
    })
  })
  app.post('/api/v2/stems', async (c) => {
    let stem, audio
    try {
      const data = await c.req.formData()
      const wav = data.get('audio')
      if (!(wav instanceof File)) throw Error()
      audio = new Uint8Array(await wav.arrayBuffer())
      const metadata = parseStemMetadata(String(data.get('metadata')))
      stem = multi ? validateRecording(metadata,audio,deployment) : validateStem(metadata,audio)
      if (Number(stem.grant.validUntil) <= Date.now() / 1000) throw Error()
    } catch {
      return c.json({ error: 'Invalid WAV or standing grant' }, 400)
    }
    try {
      const id = await insert(sql, storage, stem, audio, false, scope)
      stemsCache = undefined
      return c.json({ id }, 201)
    } catch (e) {
      if (e instanceof InvalidReplacement) return c.json({ error: 'Invalid replacement authorization' }, 403)
      if (e instanceof Error && 'code' in e && e.code === '23505')
        return c.json({ error: 'Already published' }, 409)
      throw e
    }
  })
  app.get('/api/v2/orders', async (c) => {
    const payer = wallet.parse(c.req.query('payer'))
    const page = parseOptionalPage((k) => c.req.query(k), 20)
    if (page) {
      const [countRow] = await sql<{ total: number }[]>`select count(*)::int as total from license_orders o where o.payer_wallet=${payer} and exists
        (select 1 from catalog_stems s where s.id=any(o.stem_ids) and s.checkout_contract=${checkout} and s.network_id=${networkId})`
      const rows = await sql`select o.order_id, o.payer_wallet, o.order_digest, o.tx_hash, o.ledger, o.stem_ids, o.total_stroops, o.item_payouts, o.created_at, o.settlement_asset, o.settlement_mode, o.verification_provenance, o.outer_tx_hash, o.inner_tx_hash from license_orders o where o.payer_wallet=${payer} and exists
        (select 1 from catalog_stems s where s.id=any(o.stem_ids) and s.checkout_contract=${checkout} and s.network_id=${networkId})
        order by o.created_at desc, o.order_id limit ${page.limit} offset ${page.offset}`
      setPageHeaders(c, Number(countRow?.total ?? 0), page.offset, rows.length)
      return c.json(rows)
    }
    return c.json(
      await sql`select o.order_id, o.payer_wallet, o.order_digest, o.tx_hash, o.ledger, o.stem_ids, o.total_stroops, o.item_payouts, o.created_at, o.settlement_asset, o.settlement_mode, o.verification_provenance, o.outer_tx_hash, o.inner_tx_hash from license_orders o where o.payer_wallet=${payer} and exists
        (select 1 from catalog_stems s where s.id=any(o.stem_ids) and s.checkout_contract=${checkout} and s.network_id=${networkId})
        order by o.created_at desc, o.order_id`,
    )
  })
  function enrolledRecoveryPolicy() {
    const policy = {
      schema: 'stemproof/policy/2',
      networkPassphrase: deployment.networkPassphrase,
      epoch: profile,
      checkout,
      nativeSac,
      deploymentWasmHash,
      firstLedger,
      lastLedger: 0xffffffff,
      protocol: deployment.protocol,
      ...('multiAsset' in deployment ? { allowedAssets: TESTNET_ASSETS.map(a => a.contractId) } : {}),
      validatorFileSha256: validatorsSha256,
      issuedAt: String(Math.floor(Date.now() / 1000)),
      signers: [],
    }
    return { ...policy, policyId: createHash('sha256').update(JSON.stringify(policy)).digest('hex') }
  }

  function verifyBundleOnServer(p: Purchase, txHash: string, digest: string, bundle: Uint8Array): number {
    try {
      return checkBundle(p, txHash, digest, bundle)
    } catch (error) {
      logMetrics(profile, { verificationErrors: 1 })
      throw error
    }
  }

  function checkBundle(p: Purchase, txHash: string, digest: string, bundle: Uint8Array): number {
    if (!bundle.length || bundle.length > limits.proof) throw Error('Invalid proof size')
    const verified = JSON.parse(
      wasm.verifyPublicSettlement(
        encode(p),
        profile,
        txHash,
        bundle,
        encode(enrolledRecoveryPolicy()),
        Buffer.from(validators),
        multi,
      ),
    ) as { ledger: number; txHash: string; orderDigest: string }
    if (
      verified.txHash !== txHash ||
      verified.orderDigest !== digest ||
      !Number.isInteger(verified.ledger) ||
      verified.ledger < firstLedger
    )
      throw Error('Invalid proof')
    return verified.ledger
  }

  async function loadHostedBundle(txHash: string): Promise<Uint8Array | null> {
    try {
      const rows = await sql<{ bundle: string | null }[]>`
        select bundle from receipt_jobs where profile=${profile} and hash=${txHash} and state='available'
      `
      const bundle = rows[0]?.bundle
      return typeof bundle === 'string' && bundle.length ? Buffer.from(bundle, 'utf8') : null
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === '42P01') return null
      throw error
    }
  }

  async function validateOrderStems(p: Purchase, stemIds: string[]): Promise<boolean> {
    if (p.networkId !== networkId || p.checkout !== checkout || p.nativeSac !== nativeSac) return false
    if (p.items.length < deployment.minLicenses || p.items.length > deployment.maxLicenses ||
        p.items.some(item => item.allowedFlags > deployment.allowedFlags || item.grantedFlags > deployment.grantedFlags) ||
        new Set(stemIds).size !== stemIds.length) return false
    const rows = await orderStems(sql, stemIds, checkout)
    // licenseOrderDigest verified the private signature over the payer, terms and
    // source. A settled grant remains recoverable without retaining the conversation.
    return !p.items.some((x, i) => {
      const row = rows.find((r) => r.id === stemIds[i])
      if (!row) return true
      if (assets !== !!p.asset || (row.settlement_asset ?? nativeSac) !== (p.asset ?? nativeSac) ||
          (row.payee_mux_id ?? null) !== (x.payeeMuxId ?? null) || (!(x.allowedFlags & 1024) ? (row.pq_key_id ?? null) !== (x.pqKeyId ?? null) : !!row.pq_key_id && !x.pqKeyId) ||
          (assets && (row.deployment_epoch !== profile || row.payee_wallet !== x.payee))) return true
      if (deployment.privateOffers && (x.allowedFlags & 1024)) {
        return (
          row.source_digest !== x.source ||
          row.musician_key !== x.musician ||
          row.payee_wallet !== x.payee ||
          x.payee === p.payer ||
          x.price !== x.minPrice ||
          x.grantedFlags !== (x.allowedFlags & 1023)
        )
      }
      return row.grant_signature !== x.grantSignature || row.source_digest !== x.source
    })
  }

  app.post('/api/v2/intents/list', bodyLimit({ maxSize: 4096 }), async (c) => {
    c.header('Cache-Control', 'no-store')
    const parsed = authorization.extend({ payer: wallet }).safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: 'Invalid request' }, 400)
    const { payer, nonceId, signature } = parsed.data
    if (!await consumeVerifiedNonce(sql, {
      action: 'list_intents', resourceId: payer, wallet: payer, nonceId, signature,
    }, scope)) return c.json({ error: 'Authorization denied' }, 403)
    const rows = await sql<CheckoutIntentRow[]>`
      select * from checkout_intents
      where network_id=${networkId}
        and deployment_epoch=${profile}
        and payer=${payer}
      order by created_at desc
      limit 50
    `
    return c.json(rows.map(formatIntent))
  })
  app.post('/api/v2/intents', async (c) => {
    c.header('Cache-Control', 'no-store')
    const body = await c.req.json().catch(() => null)
    const parsed = createIntentSchema.and(authorization).safeParse(body)
    if (!parsed.success) return c.json({ error: 'Invalid intent' }, 400)
    const { nonceId, signature, ...input } = parsed.data
    if (!allowedAssets.some(a => a.contractId === input.settlementAsset))
      return c.json({ error: 'Unsupported settlement asset' }, 400)
    if (
      !(await consumeVerifiedNonce(
        sql,
        {
          action: 'checkout_intent',
          resourceId: input.idempotencyKey,
          ...(input.initialState === 'signing' && {
            payloadDigest: createHash('sha256').update(JSON.stringify(input)).digest('hex'),
          }),
          wallet: input.payer,
          nonceId,
          signature,
        },
        scope,
      ))
    ) {
      return c.json({ error: 'Authorization denied' }, 403)
    }
    let result = await createOrGetIntent(sql, { networkId, epoch: profile }, input)
    if (result.status === 'active_conflict' && input.initialState === 'signing' &&
        await reconcileExpiredIntent(sql, networkId, input.payer)) {
      result = await createOrGetIntent(sql, { networkId, epoch: profile }, input)
    }
    if (result.status === 'active_conflict') {
      return c.json({ error: 'Active checkout exists', code: 'ACTIVE_INTENT_CONFLICT' }, 409)
    }
    if (result.status === 'order_conflict') {
      return c.json({ error: 'Order conflict', code: 'ORDER_CONFLICT' }, 409)
    }
    if (result.status !== 'created' && result.status !== 'existing') {
      return c.json({ error: 'Order conflict' }, 409)
    }
    if (input.initialState === 'signing' && result.status !== 'created') {
      return c.json({ error: 'Reconcile the existing payment before signing again.' }, 409)
    }
    return c.json(formatIntent(result.intent), result.status === 'created' ? 201 : 200)
  })
  app.post('/api/v2/intents/:intentId/transition', async (c) => {
    c.header('Cache-Control', 'no-store')
    const intentId = c.req.param('intentId')
    if (!uuid.safeParse(intentId).success) return c.json({ error: 'Invalid intent' }, 400)
    const body = await c.req.json().catch(() => null)
    const parsed = transitionIntentSchema.and(z.strictObject({ payer: wallet })).and(authorization).safeParse(body)
    if (!parsed.success) return c.json({ error: 'Invalid intent transition' }, 400)
    const { nonceId, signature, payer, ...input } = parsed.data
    if (
      !(await consumeVerifiedNonce(
        sql,
        {
          action: 'checkout_intent',
          resourceId: intentId + '/' + input.state,
          wallet: payer,
          nonceId,
          signature,
        },
        scope,
      ))
    ) {
      return c.json({ error: 'Authorization denied' }, 403)
    }
    const result = await transitionIntent(sql, { networkId, epoch: profile }, intentId, payer, input)
    if (result.status === 'not_found') return c.json({ error: 'Intent not found' }, 404)
    if (result.status === 'invalid_transition') {
      return c.json({ error: 'Invalid intent state transition', code: 'INVALID_TRANSITION' }, 409)
    }
    if (result.status === 'hash_conflict') {
      return c.json({ error: 'Transaction hash mismatch', code: 'HASH_CONFLICT' }, 409)
    }
    if (result.status !== 'updated') {
      return c.json({ error: 'Invalid intent state transition' }, 409)
    }
    return c.json(formatIntent(result.intent))
  })
  app.post('/api/v2/orders', async (c) => {
    let p: Purchase, digest: string, txHash: string, stemIds: string[]
    try {
      const body = JSON.parse(wasm.strictJson(new Uint8Array(await c.req.arrayBuffer())))
      p = body.purchase
      digest = hex(multi ? wasm.licenseOrderDigest(encode(p)) : wasm.orderDigest(encode(p)))
      txHash = hash.parse(body.txHash)
      stemIds = uuid.array().length(p.items.length).parse(body.stemIds)
    } catch {
      return c.json({ error: 'Invalid order' }, 400)
    }
    if (!await validateOrderStems(p, stemIds)) {
      return c.json({ error: 'Wrong stems' }, 400)
    }
    const intentCheck = await checkOrderAgainstIntent(sql, {
      networkId,
      epoch: profile,
      payer: p.payer,
      orderId: p.orderId,
      digest,
      txHash,
      stemIds,
    })
    if (intentCheck.matched && intentCheck.conflict) {
      return c.json({ error: 'Order conflict' }, 409)
    }
    const existing = await existingSettlement(sql, p, txHash)
    if (existing.length > 0) {
      if (existing.length === 1 && matchesSettlement(existing[0]!, p, stemIds, digest, txHash)) {
        await markIntentVerified(sql, {
          networkId,
          epoch: profile,
          payer: p.payer,
          orderId: p.orderId,
          txHash,
          ledger: Number(existing[0]!.ledger),
        })
        return c.json({ txHash, ledger: Number(existing[0]!.ledger) })
      }
      return c.json({ error: 'Order conflict' }, 409)
    }
    let verifiedLedger: number | undefined
    const result = await lookup({ purchase: p, profile }, txHash, digest)
    if (result?.stage === 'failed') {
      return c.json({ error: 'Transaction failed' }, 409)
    }
    if (result?.stage === 'confirmed' && result.ledger) {
      verifiedLedger = result.ledger
    } else {
      const bundle = await loadHostedBundle(txHash)
      if (bundle) {
        try {
          verifiedLedger = verifyBundleOnServer(p, txHash, digest, bundle)
        } catch {
          return c.json({ error: 'Settlement unconfirmed' }, 409)
        }
      }
    }
    if (!verifiedLedger) {
      return c.json({ error: 'Settlement unconfirmed' }, 409)
    }
    const saved = await recordSettlement(sql, p, stemIds, digest, txHash, verifiedLedger, result?.stage === 'confirmed' ? 'rpc_provisional' : 'archive_verified', result?.innerTxHash)
    if (saved.status === 'conflict') {
      return c.json({ error: 'Order conflict' }, 409)
    }
    await markIntentVerified(sql, {
      networkId,
      epoch: profile,
      payer: p.payer,
      orderId: p.orderId,
      txHash,
      ledger: saved.ledger,
    })
    return c.json({ txHash, ledger: saved.ledger })
  })
  app.post('/api/v2/orders/recover', async (c) => {
    let p: Purchase, digest: string, txHash: string, stemIds: string[], proofBytes: Uint8Array
    try {
      const data = await c.req.formData()
      const meta = data.get('metadata')
      const proof = data.get('proof')
      if (typeof meta !== 'string' || Buffer.byteLength(meta, 'utf8') > 256 * 1024 || !(proof instanceof File)) {
        throw Error('Invalid recovery form')
      }
      if (proof.size <= 0 || proof.size > limits.proof) {
        return c.json({ error: 'Recovery payload exceeds limit' }, 413)
      }
      const body = JSON.parse(wasm.strictJson(Buffer.from(meta, 'utf8')))
      p = body.purchase
      digest = hex(multi ? wasm.licenseOrderDigest(encode(p)) : wasm.orderDigest(encode(p)))
      txHash = hash.parse(body.txHash)
      stemIds = uuid.array().length(p.items.length).parse(body.stemIds)
      proofBytes = new Uint8Array(await proof.arrayBuffer())
      if (!proofBytes.length || proofBytes.length > limits.proof) {
        return c.json({ error: 'Recovery payload exceeds limit' }, 413)
      }
    } catch {
      return c.json({ error: 'Invalid order' }, 400)
    }
    if (!await validateOrderStems(p, stemIds)) {
      return c.json({ error: 'Wrong stems' }, 400)
    }
    const intentCheck = await checkOrderAgainstIntent(sql, {
      networkId,
      epoch: profile,
      payer: p.payer,
      orderId: p.orderId,
      digest,
      txHash,
      stemIds,
    })
    if (intentCheck.matched && intentCheck.conflict) {
      return c.json({ error: 'Order conflict' }, 409)
    }
    let verifiedLedger: number
    try {
      verifiedLedger = verifyBundleOnServer(p, txHash, digest, proofBytes)
    } catch {
      return c.json({ error: 'Invalid proof' }, 409)
    }
    const existing = await existingSettlement(sql, p, txHash)
    if (existing.length > 0) {
      if (existing.length === 1 && matchesSettlement(existing[0]!, p, stemIds, digest, txHash, verifiedLedger)) {
        await markIntentVerified(sql, {
          networkId,
          epoch: profile,
          payer: p.payer,
          orderId: p.orderId,
          txHash,
          ledger: Number(existing[0]!.ledger),
        })
        return c.json({ txHash, ledger: Number(existing[0]!.ledger) })
      }
      return c.json({ error: 'Order conflict' }, 409)
    }
    const saved = await recordSettlement(sql, p, stemIds, digest, txHash, verifiedLedger)
    if (saved.status === 'conflict') {
      return c.json({ error: 'Order conflict' }, 409)
    }
    await markIntentVerified(sql, {
      networkId,
      epoch: profile,
      payer: p.payer,
      orderId: p.orderId,
      txHash,
      ledger: saved.ledger,
    })
    return c.json({ txHash, ledger: saved.ledger })
  })
  return app
}
