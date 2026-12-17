import { readFileSync } from 'node:fs'
import { test, expect } from 'vitest'
import { validateStem } from '../../apps/workspace-service/src/catalog.ts'
const seeds = JSON.parse(readFileSync('fixtures/catalog.json', 'utf8'))
test('real wallet grants bind each recording, price, agreement and allowed edits', () => {
  for (const seed of seeds) {
    const path = ['drums', 'bass', 'keys'][seed.grant.slot]
    const audio = readFileSync('fixtures/audio/' + path + '.wav')
    expect(validateStem(seed, audio).frames).toBe(720000)
    const changed = Buffer.from(audio)
    changed[100] = changed[100]! ^ 1
    expect(() => validateStem(seed, changed)).toThrow()
    for (const patch of [
      { agreement: seed.agreement + '!' },
      { grantSignature: '00'.repeat(64) },
      { grant: { ...seed.grant, allowedFlags: 255 } },
      { grant: { ...seed.grant, minPrice: '1' } },
      { grant: { ...seed.grant, payee: seeds[(seed.grant.slot + 1) % 3].grant.payee } },
    ])
      expect(() => validateStem({ ...seed, ...patch }, audio)).toThrow()
  }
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
