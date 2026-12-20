import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { ARRANGEMENT } from '../../packages/stellar/src/deployment.ts'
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
