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
