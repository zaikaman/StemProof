import { createHash } from 'node:crypto'
import { StrKey } from '@stellar/stellar-sdk'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import type postgres from 'postgres'
import { z } from 'zod'
import * as wasm from '../../../generated/stemproof.js'
import { limits } from '../../../packages/protocolLimits.ts'
import { TESTNET_ASSETS, TESTNET_USDC, TESTNET_XLM } from '../../../packages/stellar/src/assets.ts'
import { DEPLOYMENTS, TESTNET as net } from '../../../packages/stellar/src/deployment.ts'
import { feePolicySummary } from '../../../packages/stellar/src/feePolicy.ts'
import { assertProfile, type Profile } from '../../../packages/stellar/src/network.ts'
import { logMetrics } from '../../receipt-service/src/logging.ts'
import { consumeVerifiedNonce, mountAuthNonceRoutes, type ChallengeScope } from './authNonce.ts'
import { mountMusicianAndReportRoutes } from './catalogMusicians.ts'
import { mountOrderAndIntentRoutes } from './catalogOrders.ts'
import { insert } from './catalogRepository.ts'
import {
  createAudioCache,
  etagMatches,
  formatStemRow,
  livePolicy,
  setPageHeaders,
  stemQuerySchema,
  uuid,
  validators,
  validatorsSha256,
  type RawStemRow,
  type Storage,
} from './catalogTrust.ts'
import {
  authorization,
  escapeLike,
  hash,
  InvalidReplacement,
  normalizeMusicalKey,
  parseStemMetadata,
  validateRecording,
  validateStem,
  wallet,
} from './catalogValidation.ts'
import { mountPermissions } from './permissions.ts'
import { reviews } from './reviews.ts'
import { studioSync } from './studioSync.ts'

export { normalizeMusicalKey, validateRecording, validateStem } from './catalogValidation.ts'
export { applyMarketplaceSchema } from './catalogRepository.ts'
export { arrangementSeeds, ensureCatalogSchema, seedArrangementStems, seedDefaultStems, seedRecordings } from './catalogSeeds.ts'
export type { Storage } from './catalogTrust.ts'

const { networkId, nativeSac } = net

export function catalog(sql: postgres.Sql, storage: Storage, origin: string, deployment: Profile = net,
  runtime?: { signal: AbortSignal; agentCatalog: boolean }) {
  const { checkout, epoch: profile, firstLedger, deploymentWasmHash } = deployment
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
  app.use('/api/v2/*', cors({ origin, exposeHeaders: ['X-Total-Count', 'X-Has-More'], maxAge: 600 }))
  const uploadLimit = bodyLimit({
    maxSize: 24 * 1024 * 1024,
    onError: (c) => c.json({ error: 'Upload exceeds 24 MiB' }, 413),
  })
  const recoveryLimit = bodyLimit({
    maxSize: limits.proof + 512 * 1024,
    onError: (c) => c.json({ error: 'Recovery payload exceeds limit' }, 413),
  })
  const scope: ChallengeScope = { origin, networkId, epoch: profile }
  const reviewClientLimit = bodyLimit({ maxSize: 16 * 1024 })
  app.use('/api/v2/reviews/:token/*', (c, next) =>
    c.req.param('token') === 'uploads' ? next() : reviewClientLimit(c, next),
  )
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
        : c.req.path === '/api/v2/sync/objects' && c.req.method === 'POST'
          ? next()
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
    ...(multi ? { manifestVersion: deployment.manifestVersion, maxLicenses: deployment.maxLicenses } : {}),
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

  const loadAudioCached = createAudioCache(sql, storage, checkout, networkId)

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

    const parsed = (multi ? stemQuerySchema.safeExtend({ flags: z.coerce.number().int().min(0).max(1023).optional() }) : stemQuerySchema).parse(rawQuery)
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

  mountMusicianAndReportRoutes(app, sql, {
    scope,
    checkout,
    networkId,
    nativeSac,
    profile,
    assets,
    invalidateStems: () => { stemsCache = undefined },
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
      stem = multi ? validateRecording(metadata, audio, deployment) : validateStem(metadata, audio)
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

  mountOrderAndIntentRoutes(app, sql, { deployment, scope, multi, assets, allowedAssets })
  return app
}
