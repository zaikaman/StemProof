import 'fake-indexeddb/auto'
import { expect, test } from 'vitest'
import { fresh, list, projectWriter, read, recordingStorage, removeMix, ProjectConflict } from './projects'

test('deletion preserves references across versions and projects and blocks stale writers', async () => {
  const first = fresh()
  first.session.sources.push({ id: 'shared', name: 'take.wav', frames: 1, channels: 1, pcm: new Uint8Array(2) })
  const save = projectWriter()
  await save(first, 'First cut')
  const stale = projectWriter(1)
  const copy = { ...first, id: crypto.randomUUID() }
  const saveCopy = projectWriter()
  await saveCopy(copy)
  await save({ ...first, session: fresh().session })
  await expect(stale.remove(first.id)).rejects.toThrow(/changed/)
  await saveCopy.remove(copy.id)
  expect(await recordingStorage(true)).toEqual({ bytes: 2, unused: 0 })
  const version = (await list()).find(v => v.parent === first.id)!
  await expect(read(version.id, true)).rejects.toThrow(/unavailable/)
  expect(version.name).toBe('First cut')
  expect((await read(version.id))?.project.session.sources[0]?.pcm.byteLength).toBe(2)
  await removeMix(version)
  expect((await recordingStorage()).unused).toBe(2)
  expect((await recordingStorage(true)).bytes).toBe(0)
  await save(first, 'Last cut')
  await save.remove(first.id)
  await expect(stale(first)).rejects.toBeInstanceOf(ProjectConflict)
  expect(await list()).toEqual([])
  expect(await read()).toBeUndefined()
})
