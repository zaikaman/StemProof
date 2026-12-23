import { assertProfile, checkNetwork, rpcServer, type Profile } from '../../../packages/stellar/src/network.ts'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { cors } from 'hono/cors'
import type postgres from 'postgres'
import { z } from 'zod'
import * as wasm from '../../../generated/stemproof.js'
import { TESTNET as net, ARRANGEMENT, HISTORICAL_ARRANGEMENT } from '../../../packages/stellar/src/deployment.ts'
import { lookup } from '../../../packages/stellar/src/lookup.ts'
import { consumeVerifiedNonce, mountAuthNonceRoutes } from './authNonce.ts'
import { mountPermissions } from './permissions.ts'
import { studioSync } from './studioSync.ts'
import { reviews } from './reviews.ts'
import { synthesizePreviewWav } from './previewAudio.ts'
import type { Purchase } from '../../../packages/stellar/src/types.ts'

export interface Storage {
  get(key: string): Promise<Uint8Array>
  put(key: string, bytes: Uint8Array | AsyncIterable<Uint8Array>): Promise<void>
  remove(key: string): Promise<void>
}
const file = (name: string) => readFileSync(new URL('../../../' + name, import.meta.url))
wasm.initSync({ module: file('generated/stemproof_bg.wasm') })
const validators = file('fixtures/trust/validators.toml').toString()
const validatorsSha256 = createHash('sha256').update(validators).digest('hex')
const { networkId, checkout, nativeSac } = net
const snapshot = JSON.parse(file('fixtures/trust/policy.json').toString())
async function livePolicy(net: Profile) {
  const {checkout,nativeSac,deploymentWasmHash,firstLedger,epoch:profile}=net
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
const shortText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^\P{Cc}+$/u)
const decimal = z.string().regex(/^(0|[1-9]\d{0,19})$/)
const wallet = z.string().refine(wasm.validPayout)

const CAMELOT_KEYS: ReadonlyArray<{ canonical: string; camelot: string; aliases: readonly string[] }> = [
  { canonical: 'Ab minor', camelot: '1A', aliases: ['ab minor', 'ab min', 'abm', 'g# minor', 'g# min', 'g#m'] },
  { canonical: 'Eb minor', camelot: '2A', aliases: ['eb minor', 'eb min', 'ebm', 'd# minor', 'd# min', 'd#m'] },
  { canonical: 'Bb minor', camelot: '3A', aliases: ['bb minor', 'bb min', 'bbm', 'a# minor', 'a# min', 'a#m'] },
  { canonical: 'F minor', camelot: '4A', aliases: ['f minor', 'f min', 'fm'] },
  { canonical: 'C minor', camelot: '5A', aliases: ['c minor', 'c min', 'cm'] },
  { canonical: 'G minor', camelot: '6A', aliases: ['g minor', 'g min', 'gm'] },
  { canonical: 'D minor', camelot: '7A', aliases: ['d minor', 'd min', 'dm'] },
  { canonical: 'A minor', camelot: '8A', aliases: ['a minor', 'a min', 'am'] },
  { canonical: 'E minor', camelot: '9A', aliases: ['e minor', 'e min', 'em'] },
  { canonical: 'B minor', camelot: '10A', aliases: ['b minor', 'b min', 'bm'] },
  { canonical: 'F# minor', camelot: '11A', aliases: ['f# minor', 'f# min', 'f#m', 'gb minor', 'gb min', 'gbm'] },
  { canonical: 'C# minor', camelot: '12A', aliases: ['c# minor', 'c# min', 'c#m', 'db minor', 'db min', 'dbm'] },
  { canonical: 'B major', camelot: '1B', aliases: ['b major', 'b maj', 'b'] },
  { canonical: 'F# major', camelot: '2B', aliases: ['f# major', 'f# maj', 'f#', 'gb major', 'gb maj', 'gb'] },
  { canonical: 'Db major', camelot: '3B', aliases: ['db major', 'db maj', 'db', 'c# major', 'c# maj', 'c#'] },
  { canonical: 'Ab major', camelot: '4B', aliases: ['ab major', 'ab maj', 'ab', 'g# major', 'g# maj', 'g#'] },
  { canonical: 'Eb major', camelot: '5B', aliases: ['eb major', 'eb maj', 'eb', 'd# major', 'd# maj', 'd#'] },
  { canonical: 'Bb major', camelot: '6B', aliases: ['bb major', 'bb maj', 'bb', 'a# major', 'a# maj', 'a#'] },
  { canonical: 'F major', camelot: '7B', aliases: ['f major', 'f maj', 'f'] },
  { canonical: 'C major', camelot: '8B', aliases: ['c major', 'c maj', 'c'] },
  { canonical: 'G major', camelot: '9B', aliases: ['g major', 'g maj', 'g'] },
  { canonical: 'D major', camelot: '10B', aliases: ['d major', 'd maj', 'd'] },
  { canonical: 'A major', camelot: '11B', aliases: ['a major', 'a maj', 'a'] },
  { canonical: 'E major', camelot: '12B', aliases: ['e major', 'e maj', 'e'] },
]

const KEY_LOOKUP = new Map<string, string>()
for (const entry of CAMELOT_KEYS) {
  KEY_LOOKUP.set(entry.camelot.toLowerCase(), entry.canonical)
  KEY_LOOKUP.set(entry.canonical.toLowerCase(), entry.canonical)
  for (const alias of entry.aliases) KEY_LOOKUP.set(alias, entry.canonical)
}

export function normalizeMusicalKey(input: string): string | null {
  const cleaned = input.trim().replace(/\s+/g, ' ').toLowerCase()
  if (!cleaned) return null
  return KEY_LOOKUP.get(cleaned) ?? null
}

function escapeLike(input: string): string {
  return input.replace(/[\\%_]/g, (ch) => '\\' + ch)
}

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
const authorization = z.strictObject({
  nonceId: z.uuid(),
  signature: z.string().regex(/^[a-f0-9]{128}$/),
})
class InvalidReplacement extends Error {}
const submission = z.strictObject({
  replacesStemId: z.uuid().optional(),
  unlistAuthorization: authorization.optional(),
  title: label,
  artistName: label,
  genre: shortText(40).optional().default('Electronic'),
  bpm: z.int().min(40).max(240).nullable().optional(),
  musicalKey: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .refine((v) => normalizeMusicalKey(v) !== null, 'Invalid musical key')
    .transform((v) => normalizeMusicalKey(v)!)
    .nullable()
    .optional(),
  energy: z.number().min(0).max(1).nullable().optional(),
  tags: z
    .array(shortText(24))
    .max(8)
    .optional()
    .default([])
    .transform((items) => {
      const seen = new Set<string>()
      const out: string[] = []
      for (const item of items) {
        const key = item.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        out.push(item)
      }
      return out
    }),
  grant: grantSchema,
  agreement: z
    .string()
    .min(1)
    .refine((s) => Buffer.byteLength(s) <= 16384 && !/\p{Cc}/u.test(s.replace(/[\t\r\n]/g, ''))),
  grantSignature: z.string().regex(/^[a-f0-9]{128}$/),
})
function parseStemMetadata(raw: string): unknown {
  if (Buffer.byteLength(raw) > 64 * 1024) throw Error('Metadata too large')
  let i = 0
  const len = raw.length
  const skipWs = () => {
    while (i < len && (raw[i] === ' ' || raw[i] === '\t' || raw[i] === '\n' || raw[i] === '\r')) i++
  }
  const parseString = (): string => {
    const start = i
    if (raw[i] !== '"') throw Error('Expected string')
    i++
    while (i < len) {
      const ch = raw.charCodeAt(i)
      if (ch < 0x20) throw Error('Control char in string')
      if (ch === 0x5c) {
        i += 2
        continue
      }
      if (ch === 0x22) {
        i++
        return JSON.parse(raw.slice(start, i)) as string
      }
      i++
    }
    throw Error('Unterminated string')
  }
  const parseValue = (depth: number): unknown => {
    if (depth > 16) throw Error('Depth limit exceeded')
    skipWs()
    if (i >= len) throw Error('Unexpected end')
    const ch = raw[i]!
    if (ch === '"') return parseString()
    if (ch === '{') {
      i++
      skipWs()
      const obj: Record<string, unknown> = {}
      const seen = new Set<string>()
      if (raw[i] === '}') {
        i++
        return obj
      }
      while (true) {
        skipWs()
        const key = parseString()
        if (seen.size >= 1024 || seen.has(key) || key === '__proto__') throw Error('Invalid key')
        seen.add(key)
        skipWs()
        if (raw[i] !== ':') throw Error('Expected colon')
        i++
        obj[key] = parseValue(depth + 1)
        skipWs()
        if (raw[i] === '}') {
          i++
          return obj
        }
        if (raw[i] !== ',') throw Error('Expected comma')
        i++
      }
    }
    if (ch === '[') {
      i++
      skipWs()
      const arr: unknown[] = []
      if (raw[i] === ']') {
        i++
        return arr
      }
      while (true) {
        arr.push(parseValue(depth + 1))
        skipWs()
        if (raw[i] === ']') {
          i++
          return arr
        }
        if (raw[i] !== ',') throw Error('Expected comma')
        i++
      }
    }
    if (raw.startsWith('true', i)) {
      i += 4
      return true
    }
    if (raw.startsWith('false', i)) {
      i += 5
      return false
    }
    if (raw.startsWith('null', i)) {
      i += 4
      return null
    }
    const numMatch = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(raw.slice(i))
    if (!numMatch) throw Error('Invalid token')
    i += numMatch[0].length
    const n = Number(numMatch[0])
    if (!Number.isFinite(n)) throw Error('Non-finite number')
    if (Number.isInteger(n) && !Number.isSafeInteger(n)) throw Error('Unsafe integer')
    return n
  }
  const parsed = parseValue(0)
  skipWs()
  if (i !== len) throw Error('Trailing data')
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !('grant' in parsed)) {
    throw Error('Missing grant')
  }
  wasm.strictJson(Buffer.from(JSON.stringify((parsed as { grant: unknown }).grant)))
  return parsed
}

export function validateStem(data: unknown, audio: Uint8Array) {
  const stem = submission.parse(data)
  const { grant: g, agreement, grantSignature } = stem
  const { frames, digest } = JSON.parse(wasm.importMono(audio))
  if (
    frames > 5760000 ||
    digest !== g.source ||
    BigInt(g.validUntil) > 253402300799n ||
    hex(wasm.agreementDigest(agreement)) !== g.agreementDigest ||
    !wasm.verifyStandingGrant(encode(g), Buffer.from(grantSignature, 'hex'))
  )
    throw Error('Invalid grant')
  return { ...stem, frames }
}
export function validateRecording(data: unknown, audio: Uint8Array, deployment: Profile) {
  if (deployment.checkout === net.checkout || deployment.networkId !== networkId || deployment.nativeSac !== nativeSac)
    throw Error('Expected a separate arrangement deployment')
  const grant = grantSchema.omit({slot:true}).extend({
    checkout: z.literal(deployment.checkout),
    allowedFlags: z.int().min(0).max(1023),
  })
  const stem = submission.extend({grant}).parse(data)
  const g = stem.grant
  const { frames, digest, channels } = JSON.parse(wasm.importRecording(audio))
  if (digest !== g.source || BigInt(g.validUntil) > 253402300799n ||
      hex(wasm.agreementDigest(stem.agreement)) !== g.agreementDigest ||
      !wasm.verifyLicenseGrant(encode(g), Buffer.from(stem.grantSignature,'hex')))
    throw Error('Invalid recording grant')
  return {...stem, frames, channels, grant:{...g,slot:null}}
}

async function insert(
  sql: postgres.Sql,
  storage: Storage,
  stem: ReturnType<typeof validateStem> | ReturnType<typeof validateRecording>,
  audio: Uint8Array,
  seeded: boolean,
) {
  const { grant: g, grantSignature, frames, title, artistName, agreement, genre, bpm, musicalKey, energy, tags } =
    stem
  const checkout = g.checkout
  const normalizedKey = musicalKey ? (normalizeMusicalKey(musicalKey) ?? musicalKey) : null
  const id = randomUUID(),
    key = 'catalog/' + id + '.wav'
  const previewKey = 'previews/' + id + '.wav'
  const preview = synthesizePreviewWav(audio)
  const checksum = createHash('sha256').update(preview).digest('hex')
  try {
    await Promise.all([storage.put(key, audio), storage.put(previewKey, preview)])
    const save = async (tx: postgres.Sql | postgres.TransactionSql) => {
      if (stem.replacesStemId) {
        const [old] = await tx`select active from catalog_stems where id=${stem.replacesStemId}
          and payee_wallet=${g.payee} and checkout_contract=${checkout} and network_id=${networkId} for update`
        if (!old) throw new InvalidReplacement()
        if (old.active) {
          if (!stem.unlistAuthorization || !await consumeVerifiedNonce(tx, {
            ...stem.unlistAuthorization, action: 'unlist_stem', resourceId: stem.replacesStemId, wallet: g.payee,
          })) throw new InvalidReplacement()
          await tx`update catalog_stems set active=false,unlisted_at=now() where id=${stem.replacesStemId}`
        }
      }
      await tx`insert into catalog_stems(id,slot,title,artist_name,genre,bpm,musical_key,energy,tags,musician_key,payee_wallet,source_digest,frames,min_price_stroops,allowed_flags,use_code,valid_from,valid_until,agreement_text,agreement_digest,grant_signature,network_id,checkout_contract,object_key,seeded,replaces_stem_id,preview_object_key,preview_sha256,channels)
values(${id},${g.slot},${title},${artistName},${genre},${bpm ?? null},${normalizedKey},${energy ?? null},${tags}::text[],${g.musician},${g.payee},${g.source},${frames},${g.minPrice},${g.allowedFlags},1,${g.validFrom},${g.validUntil},${agreement},${g.agreementDigest},${grantSignature},${networkId},${checkout},${key},${seeded},${stem.replacesStemId ?? null},${previewKey},${checksum},${"channels" in stem ? stem.channels : 1})`
    }
    if (stem.replacesStemId) await sql.begin(save)
    else await save(sql)
  } catch (error) {
    // Only remove our fresh upload after confirming that no commit references it.
    const linked = await sql`select 1 from catalog_stems where object_key=${key}`
    if (!linked.length) await Promise.all([storage.remove(key), storage.remove(previewKey)])
    throw error
  }
  return id
}
export async function applyMarketplaceSchema(sql: postgres.Sql) {
  await sql.file(fileURLToPath(new URL('./marketplace-schema.sql', import.meta.url)))
}
const seedAudio = z.string().regex(/^audio\/[a-z0-9-]+\.wav$/)
function parseSeed(raw: unknown) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid catalog seed')
  const { audio, ...metadata } = raw as Record<string, unknown>
  return { ...submission.parse(metadata), audio: seedAudio.parse(audio) }
}
const demoBios = new Map([
  ['Maya', 'Cinematic drums, handclaps and short percussive accents.'],
  ['Nia', 'Swung breaks, brushed rhythms and four-on-the-floor drum patterns.'],
  ['Mateo', 'Syncopated bass lines, pitched percussion and low strings.'],
  ['Sofia', 'Organ stabs, layered pads, string harmonies and chimes.'],
  ['Imani', 'Rolled piano chords, electric keys and mallet melodies.'],
  ['Controlled session 1', 'Drums and the reference stereo mix for the original checkout rehearsal.'],
  ['Controlled session 2', 'Bass line for the original checkout rehearsal.'],
  ['Controlled session 3', 'Keyboard part for the original checkout rehearsal.'],
])

export function arrangementSeeds() {
  return [
    // The original score in scripts/fixtures/audio.mjs uses a 120 BPM D minor progression.
    ...JSON.parse(file('fixtures/arrangement-catalog.json').toString()).map((row: {title:string}) => ({
      ...row, bpm:120, musicalKey:'D minor', tags:['Pack: First Session',row.title],
    })),
    ...JSON.parse(file('fixtures/arrangement-catalog-additions.json').toString()),
  ]
}

export async function seedArrangementStems(sql: postgres.Sql, storage: Storage) {
  await seedRecordings(sql, storage, ARRANGEMENT, arrangementSeeds())
}

export async function seedRecordings(sql: postgres.Sql, storage: Storage, deployment: Profile, rows: { audio: string }[]) {
  const profiles = new Map<string, {name: string, genres: Set<string>}>()
  const existing = await sql<{grant_signature:string, bpm:number|null}[]>`
    select grant_signature,bpm from catalog_stems where checkout_contract=${deployment.checkout} and seeded=true
  `
  const known = new Map(existing.map(row => [row.grant_signature,row.bpm]))
  const missing: { stem: ReturnType<typeof validateRecording>, bytes: Buffer }[] = []
  for (const {audio, ...metadata} of rows) {
    const bytes = file('fixtures/' + seedAudio.parse(audio))
    const stem = validateRecording(metadata, bytes, deployment)
    const wallet = stem.grant.payee
    const artist = profiles.get(wallet) ?? {name:stem.artistName, genres:new Set<string>()}
    artist.genres.add(stem.genre)
    profiles.set(wallet, artist)
    if (known.has(stem.grantSignature)) {
      if (known.get(stem.grantSignature) === null && stem.bpm) {
        await sql`update catalog_stems set bpm=${stem.bpm},musical_key=${stem.musicalKey ?? null},tags=${stem.tags}::text[]
          where grant_signature=${stem.grantSignature} and seeded=true and bpm is null`
      }
      continue
    }
    missing.push({ stem, bytes })
  }
  let next = 0
  await Promise.all(Array.from({ length: Math.min(4, missing.length) }, async () => {
    while (next < missing.length) {
      const { stem, bytes } = missing[next++]!
      try { await insert(sql, storage, stem, bytes, true) }
      catch (e) {
        if (!(e instanceof Error && 'code' in e && e.code === '23505')) {
          next = missing.length
          throw e
        }
      }
    }
  }))
  for (const [wallet,{name,genres}] of profiles) {
    const description = demoBios.get(name)
    if (!description) continue
    const bio = 'Project-controlled StemProof Testnet demo. Original synthesized audio. ' + description
    await sql`insert into musician_profiles(wallet,display_name,bio,genres)
      values(${wallet},${name},${bio},${[...genres]}::text[]) on conflict(wallet) do nothing`
  }
}

export async function seedDefaultStems(sql: postgres.Sql, storage: Storage) {
  await sql.file(fileURLToPath(new URL('./catalog-schema.sql', import.meta.url)))
  await applyMarketplaceSchema(sql)
  await sql`create index if not exists catalog_stems_active_idx on catalog_stems (checkout_contract, network_id, slot, created_at desc)`
  await sql`create index if not exists license_orders_payer_created_idx on license_orders (payer_wallet, created_at desc)`
  const seeds = z.array(z.unknown()).parse(JSON.parse(file('fixtures/catalog.json').toString())).map(parseSeed)
  if (!seeds.length) return
  const existing = await sql<{ grant_signature: string }[]>`
    select grant_signature from catalog_stems where grant_signature = any(${seeds.map((s) => s.grantSignature)}::text[])
  `
  const seen = new Set(existing.map((r) => r.grant_signature))
  for (const stem of seeds) {
    if (seen.has(stem.grantSignature)) {
      const normalizedKey = stem.musicalKey ? (normalizeMusicalKey(stem.musicalKey) ?? stem.musicalKey) : null
      await sql`
        update catalog_stems
        set genre = ${stem.genre},
            bpm = ${stem.bpm ?? null},
            musical_key = ${normalizedKey},
            energy = ${stem.energy ?? null},
            tags = ${stem.tags}::text[]
        where grant_signature = ${stem.grantSignature}
          and seeded = true
          and bpm is null
      `
      continue
    }
    const audio = file('fixtures/' + stem.audio)
    const { audio: _audio, ...metadata } = stem
    try {
      await insert(sql, storage, validateStem(metadata, audio), audio, true)
    } catch (error) {
      if (!(error instanceof Error && 'code' in error && error.code === '23505')) throw error
    }
  }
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
  grantSignature: string
  replacesStemId?: string | null
  createdAt?: Date | string | null
  grant: {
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
    replacesStemId: row.replacesStemId ?? null,
    createdAt:
      row.createdAt instanceof Date
        ? row.createdAt.toISOString()
        : typeof row.createdAt === 'string'
          ? row.createdAt
          : new Date(0).toISOString(),
    ...(row.grant.slot === null ? {channels:row.channels, grant: Object.fromEntries(Object.entries(row.grant).filter(([key])=>key!=='slot'))} : {grant:row.grant}),
  }
}

export function catalog(sql: postgres.Sql, storage: Storage, origin: string, deployment: Profile = net) {
  const {checkout,epoch:profile,firstLedger,deploymentWasmHash}=deployment
  assertProfile(deployment)
  const multi = checkout !== net.checkout
  if (deployment.networkId !== networkId || deployment.nativeSac !== nativeSac || deployment.networkPassphrase !== net.networkPassphrase)
    throw Error('Unsupported network')
  const app = new Hono()
  app.use('/api/v2/*', cors({ origin, exposeHeaders: ['X-Total-Count', 'X-Has-More'] }))
  const uploadLimit = bodyLimit({
    maxSize: 24 * 1024 * 1024,
    onError: (c) => c.json({ error: 'Upload exceeds 24 MiB' }, 413),
  })
  app.use('/api/v2/reviews/:token/*', bodyLimit({ maxSize: 16 * 1024 }))
  app.route('/api/v2/sync', studioSync(sql, storage))
  app.route('/api/v2/reviews', reviews(sql, storage))
  const requestLimit = bodyLimit({ maxSize: 4 * 1024 * 1024 })
  app.use('/api/v2/*', (c, next) =>
    c.req.path === '/api/v2/stems' && c.req.method === 'POST'
      ? uploadLimit(c, next) : requestLimit(c, next), compress())
  app.onError((e, c) =>
    c.json(
      { error: e instanceof z.ZodError ? 'Invalid input' : 'Service unavailable' },
      e instanceof z.ZodError ? 400 : 503,
    ),
  )

  const capabilitiesJson = JSON.stringify({
    network: 'testnet',
    profile,
    checkout,
    nativeSac,
    deploymentWasmHash,
    firstLedger,
    validatorsSha256,
    maxDurationSeconds: 120,
    catalogReady: true,
    ...(multi ? {manifestVersion:3, maxLicenses:16} : {}),
    auditionPreviews: true,
  })
  const capabilitiesEtag = '"' + createHash('sha256').update(capabilitiesJson).digest('hex').slice(0, 32) + '"'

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
        const rawRows = await sql<RawStemRow[]>`select id,title,artist_name as "artistName",genre,bpm,musical_key as "musicalKey",energy,tags,seeded,active,frames,agreement_text as agreement,grant_signature as "grantSignature",replaces_stem_id as "replacesStemId",created_at as "createdAt",
 channels, json_build_object('networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest) as "grant"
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
  mountAuthNonceRoutes(app, sql)
  if (multi) mountPermissions(app, sql, deployment)
  app.get('/api/v2/capabilities', (c) => {
    c.header('Cache-Control', 'public, max-age=300')
    c.header('ETag', capabilitiesEtag)
    if (etagMatches(c.req.header('if-none-match'), capabilitiesEtag)) return c.body(null, 304)
    return c.body(capabilitiesJson, 200, { 'Content-Type': 'application/json' })
  })
  app.get('/api/v2/trust', async (c) => {
    c.header('Cache-Control', 'no-store')
    return c.json({ policy: await cachedPolicy(), validators })
  })
  app.get('/api/v2/stems', async (c) => {
    const rawQuery: Record<string, string> = {}
    for (const key of ['slot', 'genre', 'bpmMin', 'bpmMax', 'key', 'priceMax', 'flags', 'payee', 'q', 'includeInactive', 'limit', 'offset']) {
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
          and (${parsed.bpmMin ?? null}::smallint is null or bpm >= ${parsed.bpmMin ?? null}::smallint)
          and (${parsed.bpmMax ?? null}::smallint is null or bpm <= ${parsed.bpmMax ?? null}::smallint)
          and (${normalizedKey}::text is null or lower(musical_key) = lower(${normalizedKey}::text))
          and (${parsed.priceMax ?? null}::numeric is null or min_price_stroops <= ${parsed.priceMax ?? null}::numeric)
          and (${parsed.flags ?? null}::integer is null or (allowed_flags & ${parsed.flags ?? null}::integer) = ${parsed.flags ?? null}::integer)
          and (${parsed.payee ?? null}::text is null or payee_wallet = ${parsed.payee ?? null}::text)
          and (${qPattern}::text is null or title ilike ${qPattern}::text or artist_name ilike ${qPattern}::text or genre ilike ${qPattern}::text or exists (select 1 from unnest(tags) as t where t ilike ${qPattern}::text))
      `
      const rawRows = await sql<RawStemRow[]>`
        select id,title,artist_name as "artistName",genre,bpm,musical_key as "musicalKey",energy,tags,seeded,active,frames,agreement_text as agreement,grant_signature as "grantSignature",replaces_stem_id as "replacesStemId",created_at as "createdAt",
          channels, json_build_object('networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest) as "grant"
        from catalog_stems
        where checkout_contract=${checkout}
          and network_id=${networkId}
          and valid_from<=extract(epoch from now())
          and valid_until>extract(epoch from now())
          and (${includeInactive}::boolean or active = true)
          and (${parsed.slot ?? null}::smallint is null or slot = ${parsed.slot ?? null}::smallint)
          and (${parsed.genre ?? null}::text is null or lower(genre) = lower(${parsed.genre ?? null}::text))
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
      select id,title,artist_name as "artistName",genre,bpm,musical_key as "musicalKey",energy,tags,seeded,active,frames,agreement_text as agreement,grant_signature as "grantSignature",replaces_stem_id as "replacesStemId",created_at as "createdAt",
        channels, json_build_object('networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest) as "grant"
      from catalog_stems
      where checkout_contract=${checkout}
        and network_id=${networkId}
        and valid_from<=extract(epoch from now())
        and valid_until>extract(epoch from now())
        and (${includeInactive}::boolean or active = true)
        and (${parsed.slot ?? null}::smallint is null or slot = ${parsed.slot ?? null}::smallint)
        and (${parsed.genre ?? null}::text is null or lower(genre) = lower(${parsed.genre ?? null}::text))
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
    if(!await consumeVerifiedNonce(sql,{...proof,action:'list_reports',resourceId:proof.wallet}))return c.json({error:'Unauthorized'},403)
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
    if(!operator(proof.wallet)||!await consumeVerifiedNonce(sql,{...proof,action:'review_reports',resourceId:proof.wallet}))return c.json({error:'Unauthorized'},403)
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
    if(!operator(proof.wallet)||!await consumeVerifiedNonce(sql,{...proof,action:'close_report',resourceId}))return c.json({error:'Unauthorized'},403)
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
    if (!await consumeVerifiedNonce(sql, { ...proof, action: 'report_recording', resourceId }))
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
    if (!await consumeVerifiedNonce(sql, { ...input, action: 'unlist_stem', resourceId: id }))
      return c.json({ error: 'Invalid authorization' }, 403)
    const changed = await sql`update catalog_stems set active=false, unlisted_at=now()
      where id=${id} and active and payee_wallet=${input.wallet}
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
    if (!await consumeVerifiedNonce(sql, { ...proof, wallet: account, action: 'update_profile', resourceId: account }))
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
    const rawStems = await sql<RawStemRow[]>`
      select id,title,artist_name as "artistName",genre,bpm,musical_key as "musicalKey",energy,tags,seeded,active,frames,agreement_text as agreement,grant_signature as "grantSignature",replaces_stem_id as "replacesStemId",created_at as "createdAt",
        channels, json_build_object('networkId',network_id,'checkout',checkout_contract,'nativeSac',${nativeSac}::text,'slot',slot,'musician',musician_key,'payee',payee_wallet,'source',source_digest,'minPrice',min_price_stroops::text,'allowedFlags',allowed_flags,'useCode',use_code,'validFrom',valid_from::text,'validUntil',valid_until::text,'agreementDigest',agreement_digest) as "grant"
      from catalog_stems
      where checkout_contract=${checkout}
        and network_id=${networkId}
        and payee_wallet=${targetWallet}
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
    const [salesAgg] = await sql<{ count: number }[]>`
      select count(*)::int as count from license_orders o
      join catalog_stems s on s.id = any(o.stem_ids)
      where s.payee_wallet = ${targetWallet} and o.payer_wallet <> ${targetWallet}
      and s.network_id=${networkId} and s.checkout_contract=${checkout}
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
    const sales = await sql<{ stemId: string, priceStroops: string, txHash: string, ledger: number,
      orderId: string, stemTitle: string, buyerWallet: string, createdAt: Date }[]>`
      select o.order_id as "orderId", o.tx_hash as "txHash", o.ledger, s.id as "stemId",
        s.title as "stemTitle", p->>'priceStroops' as "priceStroops",
        o.payer_wallet as "buyerWallet", o.created_at as "createdAt"
      from license_orders o cross join lateral jsonb_array_elements(o.item_payouts) p
      join catalog_stems s on s.id=(p->>'stemId')::uuid
      where s.payee_wallet=${account} and p->>'payee'=${account} and o.payer_wallet<>${account}
        and s.network_id=${networkId}
        and s.checkout_contract in (${checkout}, ${checkout === ARRANGEMENT.checkout ? HISTORICAL_ARRANGEMENT.checkout : checkout})
        and (p->>'priceStroops')::numeric > 0
      order by o.ledger desc, o.created_at desc, o.order_id, s.slot, s.id`
    let total = 0n
    const totals = new Map<string, { count: number, earned: bigint }>()
    for (const sale of sales) {
      const tally = totals.get(sale.stemId) ?? { count: 0, earned: 0n }
      tally.count++
      tally.earned += BigInt(sale.priceStroops)
      total += BigInt(sale.priceStroops)
      totals.set(sale.stemId, tally)
    }
    const listings = stems.map(stem => {
      const tally = totals.get(stem.id)
      return { ...stem, salesCount: tally?.count ?? 0, earnedStroops: String(tally?.earned ?? 0n) }
    })
    const bestSellers = listings.filter(s => s.salesCount).sort((a,b) =>
      BigInt(a.earnedStroops) > BigInt(b.earnedStroops) ? -1 :
      BigInt(a.earnedStroops) < BigInt(b.earnedStroops) ? 1 : b.salesCount - a.salesCount
    ).slice(0, 3)
    const pagedListings = listingsPage ? listings.slice(listingsPage.offset, listingsPage.offset + listingsPage.limit) : listings
    const pagedSales = salesPage ? sales.slice(salesPage.offset, salesPage.offset + salesPage.limit) : sales
    c.header('Cache-Control', 'no-store')
    return c.json({ wallet: account, profile, listings: pagedListings, bestSellers, sales: pagedSales,
      totalListingsCount: listings.length, totalEarnedStroops: total.toString(), totalSalesCount: sales.length })
  })

  const access = z.discriminatedUnion('mode', [
    authorization.extend({ mode: z.literal('publisher'), wallet }),
    authorization.extend({ mode: z.literal('buyer'), payer: wallet, orderId: hash }),
  ])
  app.get('/api/v2/stems/:id/original', async c => {
    c.header('Cache-Control', 'private, no-store')
    const denied = () => c.json({ error: 'Original access denied' }, 403)
    const parsed = access.safeParse(c.req.query())
    const id = c.req.param('id')
    if (!parsed.success || !uuid.safeParse(id).success) return denied()
    const auth = parsed.data
    const account = auth.mode === 'buyer' ? auth.payer : auth.wallet
    if (!await consumeVerifiedNonce(sql, {
      action: 'download_original', resourceId: id, wallet: account,
      nonceId: auth.nonceId, signature: auth.signature,
    })) return denied()
    const [row] = await sql`select id,object_key,payee_wallet,source_digest from catalog_stems
      where id=${id} and checkout_contract=${checkout} and network_id=${networkId}`
    if (!row) return denied()
    if (auth.mode === 'publisher') {
      if (account !== row.payee_wallet) return denied()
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
      const id = await insert(sql, storage, stem, audio, false)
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
      const rows = await sql`select o.order_id, o.payer_wallet, o.order_digest, o.tx_hash, o.ledger, o.stem_ids, o.total_stroops, o.item_payouts, o.created_at from license_orders o where o.payer_wallet=${payer} and exists
        (select 1 from catalog_stems s where s.id=any(o.stem_ids) and s.checkout_contract=${checkout} and s.network_id=${networkId})
        order by o.created_at desc, o.order_id limit ${page.limit} offset ${page.offset}`
      setPageHeaders(c, Number(countRow?.total ?? 0), page.offset, rows.length)
      return c.json(rows)
    }
    return c.json(
      await sql`select o.order_id, o.payer_wallet, o.order_digest, o.tx_hash, o.ledger, o.stem_ids, o.total_stroops, o.item_payouts, o.created_at from license_orders o where o.payer_wallet=${payer} and exists
        (select 1 from catalog_stems s where s.id=any(o.stem_ids) and s.checkout_contract=${checkout} and s.network_id=${networkId})
        order by o.created_at desc, o.order_id`,
    )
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
    const rows = await sql`select id,grant_signature,source_digest,musician_key,payee_wallet from catalog_stems
      where id = any(${stemIds}::uuid[]) and network_id=${networkId} and checkout_contract=${checkout}`
    // licenseOrderDigest verified the private signature over the payer, terms and
    // source. A settled grant remains recoverable without retaining the conversation.
    if (p.items.some((x, i) => !rows.some(r => r.id === stemIds[i] && (
      multi && (x.allowedFlags & 1024)
        ? r.source_digest === x.source && r.musician_key === x.musician && r.payee_wallet === x.payee
        : r.grant_signature === x.grantSignature
    ))))
      return c.json({ error: 'Wrong stems' }, 400)
    const [prior] = await sql`select tx_hash,ledger,order_digest from license_orders
      where payer_wallet=${p.payer} and order_id=${p.orderId}`
    if (prior) {
      if (prior.tx_hash !== txHash || prior.order_digest !== digest)
        return c.json({ error: 'Order conflict' }, 409)
      return c.json({ txHash, ledger: prior.ledger })
    }
    const result = await lookup({ purchase: p, profile }, txHash, digest)
    if (result?.stage !== 'confirmed' || !result.ledger)
      return c.json({ error: 'Settlement unconfirmed' }, 409)
    const total = p.items.reduce((n, x) => n + BigInt(x.price), 0n).toString()
    // Campaign terms and buyer labels stay on the producer device.
    const payouts = p.items.map(({ slot, payee, price }, i) => ({
      slot, stemId: stemIds[i], payee, priceStroops: price,
    }))
    // A confirmed settlement records the sale even if a stem was unlisted before
    // registration. Unlisting blocks future checkouts, never a paid license.
    const saved = await sql`insert into license_orders(order_id,payer_wallet,order_digest,tx_hash,ledger,stem_ids,total_stroops,campaign_label,item_payouts)
      values(${p.orderId},${p.payer},${digest},${txHash},${result.ledger!},${stemIds}::uuid[],${total},'',${JSON.stringify(payouts)}::text::jsonb)
      on conflict(payer_wallet,order_id) do update set tx_hash=excluded.tx_hash
      where license_orders.tx_hash=excluded.tx_hash and license_orders.order_digest=excluded.order_digest returning order_id`
    return saved.length ? c.json({ txHash, ledger: result.ledger }) : c.json({ error: 'Order conflict' }, 409)
  })
  return app
}
