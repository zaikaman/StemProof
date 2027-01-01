import { payoutTarget, TESTNET_ASSETS } from '../../../packages/stellar/src/assets.ts'
import { assertProfile, type Profile } from '../../../packages/stellar/src/network.ts'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import * as wasm from '../../../generated/stemproof.js'
import { TESTNET as net } from '../../../packages/stellar/src/deployment.ts'

export const file = (name: string) => readFileSync(new URL('../../../' + name, import.meta.url))
wasm.initSync({ module: file('generated/stemproof_bg.wasm') })
const { networkId, checkout, nativeSac } = net
export const encode = (v: unknown) => Buffer.from(JSON.stringify(v))
export const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')
export const hash = z.string().regex(/^[a-f0-9]{64}$/)
export const label = z
  .string()
  .trim()
  .min(1)
  .max(120)
  .regex(/^\P{Cc}+$/u)
export const shortText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^\P{Cc}+$/u)
export const decimal = z.string().regex(/^(0|[1-9]\d{0,19})$/)
export const wallet = z.string().refine(wasm.validPayout)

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

export function escapeLike(input: string): string {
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
export const authorization = z.strictObject({
  nonceId: z.uuid(),
  signature: z.string().regex(/^[a-f0-9]{128}$/),
})
export class InvalidReplacement extends Error {}
export const submission = z.strictObject({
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
export function parseStemMetadata(raw: string): unknown {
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
  const { frames, offset, digest } = JSON.parse(wasm.importMono(audio)) as {
    frames: number
    offset: number
    digest: string
  }
  if (
    frames > 5760000 ||
    digest !== g.source ||
    BigInt(g.validUntil) > 253402300799n ||
    hex(wasm.agreementDigest(agreement)) !== g.agreementDigest ||
    !wasm.verifyStandingGrant(encode(g), Buffer.from(grantSignature, 'hex'))
  )
    throw Error('Invalid grant')
  return { ...stem, frames, offset, channels: 1 }
}
export function validateRecording(data: unknown, audio: Uint8Array, deployment: Profile) {
  assertProfile(deployment)
  if (deployment.family !== 'arrangement' || deployment.networkId !== networkId || deployment.nativeSac !== nativeSac)
    throw Error('Expected a separate arrangement deployment')
  const fields = grantSchema.omit({slot:true}).extend({
    checkout: z.literal(deployment.checkout),
    allowedFlags: z.int().min(0).max(1023),
  })
  const grant = 'multiAsset' in deployment ? fields.extend({
    asset: z.string().refine(id => TESTNET_ASSETS.some(a => a.contractId === id)),
    payee: z.string().max(69),
    payeeMuxId: decimal.optional(),
    pqKeyId: hash.optional(),
  }).superRefine((g, ctx) => {
    try {
      if (payoutTarget(g.payee, g.payeeMuxId).destination !== g.payee) throw Error()
    } catch {
      ctx.addIssue({ code: 'custom', message: 'Invalid payout address or routing ID' })
    }
  }) : fields
  const stem = submission.extend({
    grant,
    pq: z.strictObject({
      publicKey: z.string().regex(/^[a-f0-9]{2624}$/),
      walletPqBindingSig: z.string().regex(/^[a-f0-9]{128}$/),
      pqSig: z.string().regex(/^[a-f0-9]{4840}$/),
    }).optional(),
  }).parse(data)
  const g = stem.grant
  const pq = stem.pq
  if (Boolean('pqKeyId' in g && g.pqKeyId) !== Boolean(pq) ||
      (pq && !wasm.verifyInlineLicenseGrant(encode(g), Buffer.from(pq.publicKey, 'hex'),
        Buffer.from(pq.walletPqBindingSig, 'hex'), Buffer.from(pq.pqSig, 'hex'))))
    throw Error('Invalid hybrid recording grant')
  const { frames, offset, digest, channels } = JSON.parse(wasm.importRecording(audio)) as {
    frames: number
    offset: number
    digest: string
    channels: number
  }
  if (digest !== g.source || BigInt(g.validUntil) > 253402300799n ||
      hex(wasm.agreementDigest(stem.agreement)) !== g.agreementDigest ||
      !wasm.verifyLicenseGrant(encode(g), Buffer.from(stem.grantSignature,'hex')))
    throw Error('Invalid recording grant')
  return {...stem, frames, offset, channels, grant:{...g,slot:null}}
}
