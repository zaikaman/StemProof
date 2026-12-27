import { StrKey } from '@stellar/stellar-sdk'
import { defaultBaseSchemaPaths, runAdditiveMigrations, type MigrationTarget } from './migrations/runner.ts'
import type postgres from 'postgres'
import { z } from 'zod'
import type { Profile } from '../../../packages/stellar/src/network.ts'
import { CATALOG } from '../../../packages/stellar/src/deployment.ts'
import type { Storage } from './catalog.ts'
import { file, submission, normalizeMusicalKey, validateStem, validateRecording } from './catalogValidation.ts'
import { insert } from './catalogRepository.ts'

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
  ['Camila', 'Indie snare grooves published with an open Testnet negotiation wallet (recut locked).'],
  ['Rohan', 'Soul bass lines published with an open Testnet negotiation wallet (recut locked).'],
  ['Tessa', 'House percussion priced in Circle Testnet USDC (Clearline pack).'],
  ['Omar', 'Warm house bass lines priced in Circle Testnet USDC (Clearline pack).'],
  ['Linh', 'Layered house chords priced in Circle Testnet USDC (Clearline pack).'],
  ['Northstar Label', 'Cinematic label release routing Circle Testnet USDC payouts through a CAP-84 W-address.'],
  ['Meridian Publishing', 'Orchestral publishing catalog routing Circle Testnet USDC payouts through a CAP-84 W-address.'],
  ['Sora', 'Ambient bells signed with hybrid Ed25519 + ML-DSA-44 post-quantum grants.'],
  ['Kofi', 'Electronic pads priced in Circle Testnet USDC with hybrid Ed25519 + ML-DSA-44 grants.'],
  ['Elena', 'Preview-only cinematic motif held for manual approval before licensing.'],
  ['Harbor Demo', 'Intentionally unfunded Testnet USDC payee demonstrating fail-closed preflight refusal.'],
])

export function arrangementSeeds() {
  const signed = JSON.parse(file('fixtures/catalog-signatures.json').toString())
  if (signed.epoch !== CATALOG.epoch) throw Error('Reissue catalog grants for the current checkout')
  return [
    // The original score in scripts/fixtures/audio.mjs uses a 120 BPM D minor progression.
    ...JSON.parse(file('fixtures/arrangement-catalog.json').toString()).map((row: {title:string}) => ({
      ...row, bpm:120, musicalKey:'D minor', tags:['Pack: First Session',row.title],
    })),
    ...JSON.parse(file('fixtures/arrangement-catalog-additions.json').toString()),
    ...JSON.parse(file('fixtures/arrangement-catalog-v4.json').toString()),
  ].map(row => ({
    ...row,
    grant: {
      ...row.grant,
      checkout: CATALOG.checkout,
      asset: row.grant.asset ?? CATALOG.nativeSac,
    },
    grantSignature: signed.signatures[row.grant.source] ?? row.grantSignature,
  }))
}

function assertTestnetSeedTarget(network: string, label: string) {
  if (network !== 'testnet') {
    throw Error(`Testnet seed routine "${label}" is forbidden on ${network}`)
  }
}

export async function ensureCatalogSchema(sql: postgres.Sql, target: MigrationTarget) {
  await runAdditiveMigrations(sql, { target, baseSchemaPaths: defaultBaseSchemaPaths() })
  await sql`create index if not exists catalog_stems_active_idx on catalog_stems (checkout_contract, network_id, slot, created_at desc)`
  await sql`create index if not exists license_orders_payer_created_idx on license_orders (payer_wallet, created_at desc)`
}

export async function seedArrangementStems(sql: postgres.Sql, storage: Storage) {
  assertTestnetSeedTarget(CATALOG.network, 'seedArrangementStems')
  await seedRecordings(sql, storage, CATALOG, arrangementSeeds())
}

export async function seedRecordings(sql: postgres.Sql, storage: Storage, deployment: Profile, rows: { audio: string; seeded?: boolean }[]) {
  assertTestnetSeedTarget(deployment.network, 'seedRecordings')
  const profiles = new Map<string, {name: string, genres: Set<string>}>()
  const existing = await sql<{grant_signature:string, bpm:number|null}[]>`
    select grant_signature,bpm from catalog_stems where checkout_contract=${deployment.checkout}
  `
  const known = new Map(existing.map(row => [row.grant_signature,row.bpm]))
  const missing: { stem: ReturnType<typeof validateRecording>, bytes: Buffer, seeded: boolean }[] = []
  for (const {audio, seeded = true, ...metadata} of rows) {
    const bytes = file('fixtures/' + seedAudio.parse(audio))
    const stem = validateRecording(metadata, bytes, deployment)
    const wallet = stem.grant.payee.startsWith('W')
      ? StrKey.encodeEd25519PublicKey(Buffer.from(stem.grant.musician, 'hex'))
      : stem.grant.payee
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
    missing.push({ stem, bytes, seeded })
  }
  let next = 0
  await Promise.all(Array.from({ length: Math.min(4, missing.length) }, async () => {
    while (next < missing.length) {
      const { stem, bytes, seeded } = missing[next++]!
      try { await insert(sql, storage, stem, bytes, seeded) }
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

export async function seedDefaultStems(
  sql: postgres.Sql,
  storage: Storage,
  target: 'testnet' | 'mainnet' = 'testnet',
) {
  assertTestnetSeedTarget(target, 'seedDefaultStems')
  await ensureCatalogSchema(sql, 'testnet')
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
