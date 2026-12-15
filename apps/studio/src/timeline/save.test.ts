import 'fake-indexeddb/auto'
import { test, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { initSync, review } from '@stemproof/generated/stemproof.js'
import { draftSession } from './save'
import { originalMix } from '../orders/project'
import { importMonoFile } from '../media/import'
import { loadGrants, attachGrant } from '../media/sourceStore'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
test('shared source hashes survive metadata, wrong replacement and stale saves', async () => {
  const read = (path: string) => readFileSync('fixtures/' + path)
  const { manifest } = JSON.parse(
    review(
      read('masters/a.wav'),
      undefined,
      read('briefs/a.json'),
      read('trust/policy.json'),
      read('trust/validators.toml'),
    ),
  )
  const file = (b: Buffer) => new File([Uint8Array.from(b)], 'recording.wav')
  const raw = read('audio/drums.wav')
  const annotated = Buffer.concat([raw, Buffer.from('JUNK\x02\0\0\0hi')])
  annotated.writeUInt32LE(annotated.length - 8, 4)
  const original = await importMonoFile(file(raw))
  const saved = await attachGrant(manifest, 0, file(annotated))
  expect(saved.hasMetadata).toBe(true)
  expect(saved.digest).toBe(original.digest)
  await expect(attachGrant(manifest, 0, file(read('audio/keys.wav')))).rejects.toThrow(/fingerprint/)
  const restored = await loadGrants(manifest)
  expect(restored[0]?.digest).toBe(original.digest)
  expect(restored[1]).toBeNull()
  const sources = manifest.purchase.items.map((item: { source: string }) => ({
    digest: item.source,
    frames: original.frames,
  }))
  const session = () => draftSession('local', manifest.purchase.orderId, sources)
  const a = session(),
    b = session(),
    recipe = originalMix(sources)
  await a.save(recipe)
  expect(await b.load()).toEqual(recipe)
  await a.save({ ...recipe, masterFrames: 720001 })
  await expect(b.save(recipe)).rejects.toThrow(/another tab/)
  await expect(a.save({ ...recipe, masterFrames: 0 })).rejects.toThrow()
  expect((await session().load())?.masterFrames).toBe(720001)
})
