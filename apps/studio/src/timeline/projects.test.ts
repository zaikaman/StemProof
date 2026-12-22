import 'fake-indexeddb/auto'
import { expect, test, vi } from 'vitest'
import { archiveMix, committed, fresh, list, openMixDatabase, projectWriter, read, recordingStorage, removeMix, result, selectMixDatabase, ProjectConflict } from './projects'

test('database and transaction failures reject and recover', async () => {
  const open = vi.spyOn(indexedDB, 'open').mockImplementation(() => {
    const req = { error: new Error('open failed'), onerror: null, onsuccess: null, onupgradeneeded: null } as unknown as IDBOpenDBRequest
    queueMicrotask(() => (req.onerror as (() => void) | null)?.())
    return req
  })
  await expect(openMixDatabase()).rejects.toThrow('open failed')
  selectMixDatabase(undefined)
  await expect(list()).rejects.toThrow('open failed')
  open.mockRestore()
  expect(await list()).toEqual([])

  const failed = { error: new Error('request failed'), result: undefined } as unknown as {
    error: Error
    onerror: (() => void) | null
  }
  const pending = result(failed as unknown as IDBRequest<unknown>)
  failed.onerror?.()
  await expect(pending).rejects.toThrow('request failed')

  const tx = { error: new Error('tx failed') } as unknown as { error: Error; onabort: (() => void) | null }
  const done = committed(tx as unknown as IDBTransaction)
  tx.onabort?.()
  await expect(done).rejects.toThrow('tx failed')
})

test('archiving the active mix activates the newest remaining mix', async () => {
  const first = fresh()
  const second = fresh()
  const third = fresh()
  await projectWriter()(first)
  await projectWriter()(second)
  await projectWriter()(third)
  await read(first.id, true)
  await archiveMix(first.id, 1, true)
  expect([second.id, third.id]).toContain((await read())?.project.id)
  for (const row of await list()) await removeMix(row)
})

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

test('archived mixes retain versions and audio and reject stale writers',async()=>{
 const mix=fresh()
 mix.session.sources.push({id:'archive-source',name:'take.wav',frames:1,channels:1,pcm:new Uint8Array(2)})
 const save=projectWriter()
 await save(mix,'Original')
 await archiveMix(mix.id,1,true)
 expect(await read()).toBeUndefined()
 expect(await list()).toEqual([])
 expect(await recordingStorage(true)).toEqual({bytes:2,unused:0})
 await expect(save(mix)).rejects.toBeInstanceOf(ProjectConflict)
 await expect(archiveMix(mix.id,1,false)).rejects.toThrow()
 await archiveMix(mix.id,2,false)
 expect((await read())?.project.id).toBe(mix.id)
 expect(await list()).toHaveLength(2)
 await removeMix((await list()).find(r=>r.id===mix.id)!)
})

test('cancelled Supervisor transfers keep the active mix and allow a new attempt', async () => {
  const prior = fresh()
  const save = projectWriter()
  await save(prior)
  const proposal = fresh()
  const transfer = projectWriter()
  const controller = new AbortController()
  const pending = transfer(proposal, '', controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect((await read())?.project.id).toBe(prior.id)
  await expect(read(proposal.id)).rejects.toThrow(/unavailable/)
  await transfer(proposal)
  expect((await read())?.project.id).toBe(proposal.id)
  await transfer.remove(proposal.id)
  await save.remove(prior.id)
})
