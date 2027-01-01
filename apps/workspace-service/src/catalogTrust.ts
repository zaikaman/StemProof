import { createHash } from 'node:crypto'
import type postgres from 'postgres'
import { z } from 'zod'
import * as wasm from '../../../generated/stemproof.js'
import { TESTNET_ASSETS } from '../../../packages/stellar/src/assets.ts'
import { TESTNET as net } from '../../../packages/stellar/src/deployment.ts'
import { TESTNET_TRUST } from '../../../packages/stellar/src/identity.ts'
import { checkNetwork, rpcServer, type Profile } from '../../../packages/stellar/src/network.ts'
import type { InlineGrantProof } from '../../../packages/stellar/src/types.ts'
import { providers } from '../../receipt-service/src/config.ts'
import { logMetrics } from '../../receipt-service/src/logging.ts'
import { decimal, file, shortText, wallet } from './catalogValidation.ts'
import { renderPreview } from './renderPreview.ts'

export interface MultipartPart {
  partNumber: number
  etag: string
}

export interface Storage {
  get(key: string): Promise<Uint8Array>
  put(key: string, bytes: Uint8Array | AsyncIterable<Uint8Array>): Promise<void>
  remove(key: string): Promise<void>
  createMultipart?(key: string): Promise<string>
  uploadPart?(key: string, uploadId: string, partNumber: number, body: Uint8Array): Promise<string>
  completeMultipart?(key: string, uploadId: string, parts: MultipartPart[]): Promise<void>
  abortMultipart?(key: string, uploadId: string): Promise<void>
}

export const validators = file('fixtures/trust/validators.toml').toString()
export const validatorsSha256 = createHash('sha256').update(validators).digest('hex')
if (validatorsSha256 !== providers[net.network].validators) throw Error('Unapproved validator snapshot')

export const uuid = z.uuid()
const MAX_AUDIO_CACHE_BYTES = 64 * 1024 * 1024

export async function livePolicy(deployment: Profile) {
  const { checkout, nativeSac, deploymentWasmHash, firstLedger, epoch: profile } = deployment
  const head = await checkNetwork(rpcServer(deployment), deployment, state => logMetrics(profile, {
    headLagMs: Math.max(0, Date.now() - Number(state.head.closeTime) * 1000),
    ttlMarginLedgers: state.ttlMarginLedgers,
  }))
  // Limit each portable policy to the same coverage span as the reviewed snapshot.
  const span = TESTNET_TRUST.ledgerWindow
  const policy = {
    schema: 'stemproof/policy/2',
    networkPassphrase: deployment.networkPassphrase,
    epoch: profile,
    checkout,
    nativeSac,
    deploymentWasmHash,
    firstLedger,
    lastLedger: Math.min(0xffffffff, head + span),
    protocol: deployment.protocol,
    ...('multiAsset' in deployment ? { allowedAssets: TESTNET_ASSETS.map(a => a.contractId) } : {}),
    validatorFileSha256: validatorsSha256,
    issuedAt: String(Math.floor(Date.now() / 1000)),
    signers: [],
  }
  logMetrics(profile, { policyMarginLedgers: policy.lastLedger - head })
  return { ...policy, policyId: createHash('sha256').update(JSON.stringify(policy)).digest('hex') }
}

export function enrolledRecoveryPolicy(deployment: Profile) {
  const policy = {
    schema: 'stemproof/policy/2',
    networkPassphrase: deployment.networkPassphrase,
    epoch: deployment.epoch,
    checkout: deployment.checkout,
    nativeSac: deployment.nativeSac,
    deploymentWasmHash: deployment.deploymentWasmHash,
    firstLedger: deployment.firstLedger,
    lastLedger: 0xffffffff,
    protocol: deployment.protocol,
    ...('multiAsset' in deployment ? { allowedAssets: TESTNET_ASSETS.map(a => a.contractId) } : {}),
    validatorFileSha256: validatorsSha256,
    issuedAt: String(Math.floor(Date.now() / 1000)),
    signers: [],
  }
  return { ...policy, policyId: createHash('sha256').update(JSON.stringify(policy)).digest('hex') }
}

export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false
  const target = etag.replace(/^W\//, '')
  return header.split(',').some((part) => {
    const token = part.trim()
    return token === '*' || token.replace(/^W\//, '') === target
  })
}

export const pageQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
})

export const stemQuerySchema = z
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

export function parseOptionalPage(query: (k: string) => string | undefined, defaultLimit = 20) {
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

export function setPageHeaders(
  c: { header: (k: string, v: string) => void },
  total: number,
  offset: number,
  returned: number,
) {
  c.header('X-Total-Count', String(total))
  c.header('X-Has-More', offset + returned < total ? '1' : '0')
}

export type RawStemRow = {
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

export function formatStemRow(row: RawStemRow) {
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
    ...(row.grant.slot == null ? { channels: row.channels, grant: Object.fromEntries(Object.entries(row.grant).filter(([key]) => key !== 'slot')) } : { grant: row.grant }),
  }
}

type AudioEntry = { bytes: Uint8Array; etag: string }

export function createAudioCache(sql: postgres.Sql, storage: Storage, checkout: string, networkId: string) {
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

  return async function loadAudioCached(id: string): Promise<AudioEntry | null> {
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
          const parsed = JSON.parse(wasm.importRecording(original)) as {
            digest: string
            frames: number
            offset: number
            channels: number
          }
          if (parsed.digest !== row.source_digest) throw Error('Corrupt audio')
          audio = renderPreview(original, parsed)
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
}
