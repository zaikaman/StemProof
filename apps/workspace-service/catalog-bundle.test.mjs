import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ARRANGEMENT, CATALOG } from '../../packages/stellar/src/deployment.ts'
import { TESTNET_USDC } from '../../packages/stellar/src/assets.ts'
import { validateRecording } from './src/catalog.ts'

test('packaged Testnet catalog contains signed audio and aligned three-wallet packs', () => {
  const fixture = name => readFileSync(new URL('../../fixtures/' + name, import.meta.url))
  const sources = new Set()
  const packs = new Map()
  for (const manifest of ['arrangement-catalog.json', 'arrangement-catalog-additions.json']) {
    for (const { audio, ...metadata } of JSON.parse(fixture(manifest))) {
      const stem = validateRecording(metadata, fixture(audio), ARRANGEMENT)
      assert(!sources.has(stem.grant.source), 'Duplicate recording ' + audio)
      sources.add(stem.grant.source)
      const name = stem.tags.find(tag => tag.startsWith('Pack: '))
      if (!name) continue
      if (!packs.has(name)) packs.set(name, [])
      packs.get(name).push(stem)
    }
  }
  assert(sources.size >= 36)
  assert(packs.size >= 8)
  for (const [name, parts] of packs) {
    assert.equal(parts.length, 3, name)
    assert.equal(new Set(parts.map(part => part.grant.payee)).size, 3, name)
    assert(parts.every(part => part.bpm && part.musicalKey), name)
    for (const field of ['bpm', 'musicalKey', 'frames'])
      assert.equal(new Set(parts.map(part => part[field])).size, 1, name + ' ' + field)
  }
})

test('packaged v4 catalog covers negotiable, USDC, muxed W-address, PQ inline, and preview-only listings', () => {
  const fixture = name => readFileSync(new URL('../../fixtures/' + name, import.meta.url))
  const rows = JSON.parse(fixture('arrangement-catalog-v4.json'))
  const sources = new Set()
  const usdcPack = []
  let negotiable = 0
  let usdc = 0
  let muxed = 0
  let pq = 0
  let previewOnly = 0
  for (const { audio, seeded = true, ...metadata } of rows) {
    const stem = validateRecording(metadata, fixture(audio), CATALOG)
    assert(!sources.has(stem.grant.source), 'Duplicate recording ' + audio)
    sources.add(stem.grant.source)
    if (!seeded && stem.grant.asset === CATALOG.nativeSac && !stem.grant.payeeMuxId) negotiable++
    if (stem.grant.asset === TESTNET_USDC.contractId) usdc++
    if (stem.grant.payeeMuxId != null) muxed++
    if (stem.grant.pqKeyId != null && stem.pq) pq++
    if ((stem.grant.allowedFlags & 3) !== 3 || (stem.grant.allowedFlags & 128)) previewOnly++
    if (stem.tags.includes('Pack: Clearline')) usdcPack.push(stem)
  }
  assert(negotiable >= 2, 'Expected negotiable XLM listings')
  assert(usdc >= 4, 'Expected USDC listings')
  assert(muxed >= 2, 'Expected CAP-84 W-address listings')
  assert(pq >= 2, 'Expected inline ML-DSA-44 listings')
  assert(previewOnly >= 1, 'Expected preview-only listing')
  assert.equal(usdcPack.length, 3)
  assert.equal(new Set(usdcPack.map(s => s.grant.payee)).size, 3)
  for (const field of ['bpm', 'musicalKey', 'frames'])
    assert.equal(new Set(usdcPack.map(s => s[field])).size, 1, 'Clearline ' + field)
})
