import { readFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { Keypair } from '@stemproof/stellar'
import { describe, expect, test } from 'vitest'
import {
  catalog,
  normalizeMusicalKey,
  validateStem,
  type Storage,
} from '../../apps/workspace-service/src/catalog.ts'

type SeedStem = {
  title: string
  artistName: string
  genre: string
  bpm: number
  musicalKey: string
  energy: number
  tags: string[]
  agreement: string
  grantSignature: string
  grant: {
    networkId: string
    checkout: string
    nativeSac: string
    slot: number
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

const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8')) as SeedStem[]

type StoredRow = {
  id: string
  slot: number
  title: string
  artistName: string
  genre: string
  bpm: number | null
  musicalKey: string | null
  energy: number | null
  tags: string[]
  seeded: boolean
  active: boolean
  frames: number
  agreement: string
  grantSignature: string
  replacesStemId: string | null
  createdAt: Date
  grant: SeedStem['grant']
}

type ProfileRow = {
  wallet: string
  displayName: string
  bio: string
  genres: string[]
  updatedAt: Date
}

type OrderRow = {
  orderId: string
  payerWallet: string
  stemIds: string[]
}

const unusedStorage: Storage = {
  async get() {
    throw new Error('Unexpected storage read')
  },
  async put() {
    throw new Error('Unexpected storage write')
  },
  async remove() {
    throw new Error('Unexpected storage remove')
  },
}

function unescapeLike(pattern: string): string {
  const inner = pattern.slice(1, -1)
  return inner.replace(/\\([%_\\])/g, '$1').toLowerCase()
}

function createFakeCatalogSql(
  initialRows: StoredRow[],
  profiles: ProfileRow[] = [],
  orders: OrderRow[] = [],
) {
  const rows = initialRows.map((r) => ({ ...r }))
  const profileMap = new Map(profiles.map((p) => [p.wallet, p]))

  const sql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.join(' ').replace(/\s+/g, ' ').trim().toLowerCase()

    if (query.includes('from catalog_stems') && query.includes('::boolean or active = true')) {
      const [
        _nativeSac,
        _checkout,
        _networkId,
        includeInactive,
        slot1,
        _slot2,
        genre1,
        _genre2,
        bpmMin1,
        _bpmMin2,
        bpmMax1,
        _bpmMax2,
        key1,
        _key2,
        priceMax1,
        _priceMax2,
        flags1,
        _flags2,
        _flags3,
        payee1,
        _payee2,
        q1,
        q2,
        q3,
        q4,
      ] = values as [
        string,
        string,
        string,
        boolean,
        number | null,
        number | null,
        string | null,
        string | null,
        number | null,
        number | null,
        number | null,
        number | null,
        string | null,
        string | null,
        string | null,
        string | null,
        number | null,
        number | null,
        number | null,
        string | null,
        string | null,
        string | null,
        string | null,
        string | null,
        string | null,
      ]
      const needle = q1 ? unescapeLike(q1) : null
      expect(q2).toBe(q1)
      expect(q3).toBe(q1)
      expect(q4).toBe(q1)
      const filtered = rows
        .filter((r) => (includeInactive ? true : r.active))
        .filter((r) => (slot1 === null ? true : r.slot === slot1))
        .filter((r) => (genre1 === null ? true : r.genre.toLowerCase() === genre1.toLowerCase()))
        .filter((r) => (bpmMin1 === null ? true : r.bpm !== null && r.bpm >= bpmMin1))
        .filter((r) => (bpmMax1 === null ? true : r.bpm !== null && r.bpm <= bpmMax1))
        .filter((r) => (key1 === null ? true : (r.musicalKey ?? '').toLowerCase() === key1.toLowerCase()))
        .filter((r) => (priceMax1 === null ? true : BigInt(r.grant.minPrice) <= BigInt(priceMax1)))
        .filter((r) => (flags1 === null ? true : (r.grant.allowedFlags & flags1) === flags1))
        .filter((r) => (payee1 === null ? true : r.grant.payee === payee1))
        .filter((r) => {
          if (!needle) return true
          return (
            r.title.toLowerCase().includes(needle) ||
            r.artistName.toLowerCase().includes(needle) ||
            r.tags.some((t) => t.toLowerCase().includes(needle))
          )
        })
        .sort((a, b) => a.slot - b.slot || b.createdAt.getTime() - a.createdAt.getTime())
      return Promise.resolve(filtered)
    }

    if (query.includes('from musician_profiles')) {
      const [targetWallet] = values as [string]
      const profile = profileMap.get(targetWallet)
      return Promise.resolve(profile ? [profile] : [])
    }

    if (query.includes('from catalog_stems') && query.includes('payee_wallet=')) {
      const [_nativeSac, _checkout, _networkId, targetWallet] = values as [
        string,
        string,
        string,
        string,
      ]
      return Promise.resolve(
        rows
          .filter((r) => r.active && r.grant.payee === targetWallet)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()),
      )
    }

    if (query.includes('from catalog_stems') && query.includes('and active = true')) {
      return Promise.resolve(
        rows
          .filter((r) => r.active)
          .sort((a, b) => a.slot - b.slot || b.createdAt.getTime() - a.createdAt.getTime()),
      )
    }

    if (query.includes('from license_orders o')) {
      const [targetWallet] = values as [string]
      const count = orders.filter((order) => {
        if (order.payerWallet === targetWallet) return false
        return order.stemIds.some((id) => rows.find((r) => r.id === id)?.grant.payee === targetWallet)
      }).length
      return Promise.resolve([{ count }])
    }

    throw new Error('Unexpected SQL query in fake catalog store: ' + query)
  }) as unknown as Parameters<typeof catalog>[0]

  return sql
}

function buildRows(): StoredRow[] {
  const base = seeds.map((seed, index) => ({
    id: `00000000-0000-4000-8000-00000000000${index + 1}`,
    slot: seed.grant.slot,
    title: seed.title,
    artistName: seed.artistName,
    genre: seed.genre,
    bpm: seed.bpm,
    musicalKey: seed.musicalKey,
    energy: seed.energy,
    tags: seed.tags,
    seeded: true,
    active: true,
    frames: 720000,
    agreement: seed.agreement,
    grantSignature: seed.grantSignature,
    replacesStemId: null,
    createdAt: new Date(1766000000000 + index * 1000),
    grant: seed.grant,
  }))
  const retiredSeed = seeds[1]!
  base.push({
    id: '00000000-0000-4000-8000-000000000099',
    slot: retiredSeed.grant.slot,
    title: 'Retired Sub',
    artistName: retiredSeed.artistName,
    genre: 'Electronic',
    bpm: 120,
    musicalKey: 'A minor',
    energy: 0.7,
    tags: ['retired', 'sub'],
    seeded: false,
    active: false,
    frames: 720000,
    agreement: retiredSeed.agreement,
    grantSignature: 'aa'.repeat(64),
    replacesStemId: null,
    createdAt: new Date(1766000009000),
    grant: retiredSeed.grant,
  })
  return base
}

describe('Marketplace catalog discovery & musician profiles', () => {
  test('seeded fixtures carry valid discovery metadata and pass validateStem()', () => {
    expect(seeds.length).toBeGreaterThanOrEqual(4)
    for (const seed of seeds) {
      const path = ['drums', 'bass', 'keys'][seed.grant.slot]
      const audio = readFileSync(`fixtures/audio/${path}.wav`)
      const validated = validateStem(seed, audio)
      expect(validated.genre).toBeTruthy()
      expect(validated.bpm).toBeGreaterThanOrEqual(40)
      expect(validated.bpm).toBeLessThanOrEqual(240)
      expect(validated.musicalKey).toBeTruthy()
      expect(validated.energy).toBeGreaterThan(0)
      expect(validated.tags.length).toBeGreaterThan(0)
    }
  })

  test('normalizeMusicalKey maps canonical, short, and Camelot codes consistently', () => {
    expect(normalizeMusicalKey('8A')).toBe('A minor')
    expect(normalizeMusicalKey('am')).toBe('A minor')
    expect(normalizeMusicalKey('a minor')).toBe('A minor')
    expect(normalizeMusicalKey('8B')).toBe('C major')
    expect(normalizeMusicalKey('C major')).toBe('C major')
    expect(normalizeMusicalKey('11A')).toBe('F# minor')
    expect(normalizeMusicalKey('Gb minor')).toBe('F# minor')
    expect(normalizeMusicalKey('invalid-key')).toBeNull()
  })

  test('GET /api/v2/stems supports all discovery filters and hides inactive stems by default', async () => {
    const rows = buildRows()
    const sql = createFakeCatalogSql(rows)
    const app = catalog(sql, unusedStorage, 'http://localhost:5173')

    const allRes = await app.request('/api/v2/stems')
    expect(allRes.status).toBe(200)
    const allStems = (await allRes.json()) as Array<{
      title: string
      active: boolean
      durationSeconds: number
      tags: string[]
    }>
    expect(allStems.map((s) => s.title)).not.toContain('Retired Sub')
    expect(allStems).toHaveLength(4)
    expect(allStems[0]!.durationSeconds).toBe(15)

    // Filter by slot + BPM range + key (Camelot 8A -> A minor) + Gain permission (16)
    const bassRes = await app.request('/api/v2/stems?slot=1&bpmMin=119&bpmMax=125&key=8A&flags=16')
    expect(bassRes.status).toBe(200)
    const bassStems = (await bassRes.json()) as Array<{ title: string }>
    expect(bassStems.map((s) => s.title)).toEqual(['Warm Sub'])

    // Filter by genre (case-insensitive)
    const synthRes = await app.request('/api/v2/stems?genre=synthwave')
    expect(synthRes.status).toBe(200)
    expect(((await synthRes.json()) as Array<{ title: string }>).map((s) => s.title)).toEqual([
      'Locked Gain',
    ])

    // Filter by max price
    const cheapRes = await app.request('/api/v2/stems?priceMax=20000000')
    expect(cheapRes.status).toBe(200)
    expect(((await cheapRes.json()) as Array<{ title: string }>).map((s) => s.title)).toEqual([
      'Tight Kit',
    ])

    // Filter by text search across title, artistName, and tags
    const tagSearch = await app.request('/api/v2/stems?q=rhodes')
    expect(tagSearch.status).toBe(200)
    expect(((await tagSearch.json()) as Array<{ title: string }>).map((s) => s.title)).toEqual([
      'Rhodes Pulse',
    ])
    const artistSearch = await app.request('/api/v2/stems?q=devon')
    expect(artistSearch.status).toBe(200)
    expect(((await artistSearch.json()) as Array<{ title: string }>).map((s) => s.title)).toEqual([
      'Locked Gain',
    ])

    // includeInactive=1 is only honored with payee filter
    const noPayeeInactive = await app.request('/api/v2/stems?includeInactive=1')
    expect(noPayeeInactive.status).toBe(200)
    expect(((await noPayeeInactive.json()) as Array<{ title: string }>).map((s) => s.title)).not.toContain(
      'Retired Sub',
    )

    const jamesPayee = seeds[1]!.grant.payee
    const withPayeeInactive = await app.request(
      `/api/v2/stems?payee=${encodeURIComponent(jamesPayee)}&includeInactive=1`,
    )
    expect(withPayeeInactive.status).toBe(200)
    expect(((await withPayeeInactive.json()) as Array<{ title: string }>).map((s) => s.title)).toEqual([
      'Retired Sub',
      'Warm Sub',
    ])
  })

  test('GET /api/v2/stems rejects invalid query filter inputs with 400', async () => {
    const app = catalog(createFakeCatalogSql(buildRows()), unusedStorage, 'http://localhost:5173')
    for (const bad of [
      '/api/v2/stems?slot=5',
      '/api/v2/stems?bpmMin=10',
      '/api/v2/stems?bpmMin=140&bpmMax=100',
      '/api/v2/stems?flags=300',
      '/api/v2/stems?priceMax=not-a-number',
      '/api/v2/stems?payee=INVALID',
    ]) {
      const res = await app.request(bad)
      expect(res.status, bad).toBe(400)
    }
  })

  test('GET /api/v2/musicians/:wallet returns profile, active stems, and non-self sales count', async () => {
    const rows = buildRows()
    const jamesWallet = seeds[1]!.grant.payee
    const sofiaWallet = seeds[2]!.grant.payee
    const externalBuyer = Keypair.random().publicKey()
    const sql = createFakeCatalogSql(
      rows,
      [
        {
          wallet: jamesWallet,
          displayName: 'James Bassworks',
          bio: 'Analog sub bass and modular low-end recordings.',
          genres: ['Electronic', 'House'],
          updatedAt: new Date('2026-12-18T00:00:00.000Z'),
        },
      ],
      [
        { orderId: randomUUID(), payerWallet: externalBuyer, stemIds: [rows[0]!.id, rows[1]!.id, rows[2]!.id] },
        // Self-owned purchase by James should not count toward totalSalesCount.
        { orderId: randomUUID(), payerWallet: jamesWallet, stemIds: [rows[0]!.id, rows[1]!.id, rows[2]!.id] },
      ],
    )
    const app = catalog(sql, unusedStorage, 'http://localhost:5173')

    const jamesRes = await app.request(`/api/v2/musicians/${encodeURIComponent(jamesWallet)}`)
    expect(jamesRes.status).toBe(200)
    const jamesBody = (await jamesRes.json()) as {
      profile: { wallet: string; displayName: string; bio: string; genres: string[] }
      stems: Array<{ title: string }>
      stats: { activeCount: number; totalSalesCount: number }
    }
    expect(jamesBody.profile.displayName).toBe('James Bassworks')
    expect(jamesBody.profile.bio).toContain('Analog sub bass')
    expect(jamesBody.stems.map((s) => s.title)).toEqual(['Warm Sub'])
    expect(jamesBody.stats).toEqual({ activeCount: 1, totalSalesCount: 1 })

    // Musician without a musician_profiles row still synthesizes public catalog profile.
    const sofiaRes = await app.request(`/api/v2/musicians/${encodeURIComponent(sofiaWallet)}`)
    expect(sofiaRes.status).toBe(200)
    const sofiaBody = (await sofiaRes.json()) as {
      profile: { displayName: string; genres: string[]; updatedAt: string | null }
      stems: Array<{ title: string }>
      stats: { activeCount: number; totalSalesCount: number }
    }
    expect(sofiaBody.profile.displayName).toBe('Sofia')
    expect(sofiaBody.profile.genres).toEqual(['Lo-Fi'])
    expect(sofiaBody.profile.updatedAt).toBeNull()
    // Both orders paid Sofia (James's self-owned order still paid external Keys stem Sofia).
    expect(sofiaBody.stats).toEqual({ activeCount: 1, totalSalesCount: 2 })

    const unknownRes = await app.request(`/api/v2/musicians/${encodeURIComponent(Keypair.random().publicKey())}`)
    expect(unknownRes.status).toBe(404)

    const invalidRes = await app.request('/api/v2/musicians/not-a-wallet')
    expect(invalidRes.status).toBe(400)
  })
})
