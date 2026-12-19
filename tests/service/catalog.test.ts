import { dashboardCatalog } from '../setup/dashboard'
import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import { validateStem } from '../../apps/workspace-service/src/catalog.ts'
const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8'))
test('real wallet grants bind each recording, price, agreement and allowed edits', () => {
  for (const seed of seeds) {
    const { audio: audioPath, ...metadata } = seed
    const audio = readFileSync('fixtures/' + audioPath)
    const { frames } = validateStem(metadata, audio)
    expect(frames).toBeGreaterThan(0)
    expect(frames).toBeLessThanOrEqual(5_760_000)
    const changed = Buffer.from(audio)
    changed[100] = changed[100]! ^ 1
    expect(() => validateStem(metadata, changed)).toThrow()
    for (const patch of [
      { agreement: seed.agreement + '!' },
      { grantSignature: '00'.repeat(64) },
      { grant: { ...seed.grant, allowedFlags: 255 } },
      { grant: { ...seed.grant, minPrice: '1' } },
      { grant: { ...seed.grant, payee: seeds[(seed.grant.slot + 1) % 3].grant.payee } },
    ])
      expect(() => validateStem({ ...metadata, ...patch }, audio)).toThrow()
  }
  expect(new Set(seeds.map((seed: { audio: string }) => seed.audio)).size).toBeGreaterThanOrEqual(11)
  expect(new Set(seeds.map((seed: { grant: { allowedFlags: number } }) => seed.grant.allowedFlags)).size).toBeGreaterThan(1)
  expect(new Set(seeds.map((seed: { bpm: number }) => seed.bpm)).size).toBeGreaterThan(1)
})
test('catalog migration contains only additive table definitions', () => {
  const sql = readFileSync('apps/workspace-service/src/catalog-schema.sql', 'utf8')
  const statements = sql
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)
  expect(statements).toHaveLength(2)
  for (const statement of statements)
    expect(statement).toMatch(/^CREATE TABLE IF NOT EXISTS (catalog_stems|license_orders) \(/)
})

test('marketplace migration is strictly additive and defines v2.1 marketplace tables', () => {
  const sql = readFileSync('apps/workspace-service/src/marketplace-schema.sql', 'utf8')
  expect(sql).not.toMatch(/\b(DROP\s+TABLE|DELETE\s+FROM|TRUNCATE)\b/i)
  expect(sql).toMatch(/CHECK\s*\(frames\s*>\s*0\s*AND\s*frames\s*<=\s*5760000\)/i)
  for (const table of ['musician_profiles', 'action_nonces', 'review_links', 'review_versions', 'review_comments']) {
    expect(sql).toContain(`CREATE TABLE IF NOT EXISTS ${table}`)
  }
  expect(sql).toContain('ADD COLUMN IF NOT EXISTS item_payouts jsonb')
})

test('stem uploads stop at 24 MiB and review requests at 240 MiB', async () => {
  const { app, db } = await dashboardCatalog()
  try {
    const preview = new Blob([new Uint8Array(44 + 120 * 48000 * 4)], { type: 'audio/wav' })
    const stem = new Blob([new Uint8Array(44 + 120 * 48000 * 2)], { type: 'audio/wav' })
    for (const [route, field, file] of [['reviews', 'v0', preview], ['stems', 'audio', stem]] as const) {
      const data = new FormData()
      data.set(field, file, 'audio.wav')
      const post = () => app.request('/api/v2/' + route, { method: 'POST', body: data })
      // Missing metadata must be rejected without creating an object.
      expect((await post()).status).toBe(400)
      if (route === 'reviews') {
        const res = await app.request('/api/v2/reviews', {
          method: 'POST', headers: { 'content-length': String(240 * 1024 * 1024 + 1) }, body: data,
        })
        expect(res.status).toBe(413)
        continue
      }
      data.set('extra', new Blob([new Uint8Array(24 * 1024 * 1024 - file.size)]))
      expect((await post()).status).toBe(413)
    }
  } finally {
    await db.close()
  }
}, 30000)
