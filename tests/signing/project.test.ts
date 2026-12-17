import { confirmAssignment, checkAssignment } from '../../apps/studio/src/orders/assignments'
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { beforeAll, expect, test, vi } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import { db } from '../../apps/studio/src/orders/db'
import { listDrafts, saveDraft, revisedDraft } from '../../apps/studio/src/orders/draft'
import { saveOrder } from '../../apps/studio/src/orders/journal'
import { createProject, prepareProject, encodeRecipe } from '../../apps/studio/src/orders/project'
import { importMonoFile } from '../../apps/studio/src/media/import'
import { loadSource, storeSource } from '../../apps/studio/src/media/sourceStore'

const fixture = (name:string) => readFileSync('fixtures/' + name)
const policy = JSON.parse(fixture('trust/policy.json').toString())
const { purchase } = JSON.parse(fixture('receipts/a/order.json').toString())
const sources = purchase.items.map((item: {source:string}) => ({ digest:item.source, frames:720000 }))
const wav = (name:string) => new File([Uint8Array.from(fixture('audio/' + name + '.wav'))], name)
beforeAll(() => { initSync({module: readFileSync('generated/stemproof_bg.wasm')}) })

test('binds a random project and order to a verified policy, payer and distinct sources', async () => {
  const musicians = [0,1,2].map(slot=>{
    const person={name:'', wallet:'',signer:policy.signers[slot].publicKey}
    return {...person,confirmation:confirmAssignment(policy,slot,person)}
  })
  const draft = { ...createProject(), people:{producer:'',client:'',musicians}, payer:purchase.payer, editor:policy.signers[3].publicKey,
    validFrom:'100', validUntil:'200' }
  const {context, terms} = await prepareProject(draft, sources, policy)
  const {people,...unassigned}=draft
  await expect(prepareProject(unassigned,sources,policy)).rejects.toThrow(/Confirm/)
  expect(()=>checkAssignment(policy,people,0,policy.signers[1].publicKey)).toThrow(/different musician/)
  expect(()=>checkAssignment(policy,people,0,policy.signers[0].publicKey)).not.toThrow()
  const changed=structuredClone(policy)
  changed.signers[0].displayLabel='Updated account'
  await expect(prepareProject(draft,sources,changed)).rejects.toThrow(/Confirm/)
  const legacy={...draft,people:{...people,musicians:musicians.map(m=>({...m,confirmation:null}))}}
  await expect(prepareProject(legacy,sources,policy)).rejects.toThrow(/Confirm/)
  expect(context).toEqual({...purchase, items:undefined, orderId:draft.orderId})
  expect(new Set([draft.orderId,draft.campaignId,draft.recipientId,createProject().orderId]).size).toBe(4)
  expect(terms).toMatchObject({useCode:1,initialRecipe:null,validFrom:'100',validUntil:'200'})
  expect(terms).not.toHaveProperty('salt')
  for (const patch of [{payer:purchase.checkout},{editor:policy.signers[0].publicKey},{validFrom:'200'},
    {validUntil:'01'},{recipientId:'bad'}]) {
    await expect(prepareProject({...draft,...patch}, sources, policy)).rejects.toThrow()
  }
  await expect(prepareProject(draft, [sources[0], sources[1], sources[0]], policy)).rejects.toThrow()
  await expect(prepareProject(draft, sources, {...policy, protocol:29})).rejects.toThrow()
  await expect(prepareProject(draft, sources, {...policy, checkout:policy.nativeSac})).rejects.toThrow()
})

test('resumes saved drafts only under the original policy and rejects stale tabs and checkout edits', async () => {
  const draft = {project:{...createProject(), payer:purchase.payer, orderId:purchase.orderId},
    digests:purchase.items.map((item:{source:string}) => item.source)}
  const revision = await saveDraft(policy, draft, 0)
  expect((await listDrafts(policy))[0]?.data).toEqual(draft)
  expect(await listDrafts({...policy, policyId:'0'.repeat(64)})).toHaveLength(0)
  const next = await saveDraft(policy, draft, revision)
  await expect(saveDraft(policy, draft, revision)).rejects.toThrow('another tab')
  const saved = await saveOrder({profile:policy.epoch, purchase, privateTerms:[]}, '1'.repeat(64))
  await expect(saveDraft(policy, draft, next)).rejects.toThrow('checkout')
  for (const status of ['pending','reconciling','paid','ready'] as const) {
    await db.orders.update(saved.key,{status})
    await expect(revisedDraft(policy,draft,next)).rejects.toThrow()
  }
  await db.orders.update(saved.key,{status:'failed'})
  const revised = await revisedDraft(policy,draft,next)
  expect(revised.project.orderId).not.toBe(purchase.orderId)
  expect(revised.digests).toEqual(draft.digests)
  expect(revised.round).toBeUndefined()
  expect((await db.orders.get(saved.key))?.status).toBe('failed')
})

test('checks original recipe in WASM and rejects wrapping inputs before encoding', () => {
  const track = { inFrame:0, outFrame:720000, startFrame:0, gainQ16:65536, mute:false }
  const tracks = [track, track, {...track, inFrame:1, startFrame:1, mute:true}]
  const encoded = encodeRecipe(720000, tracks, sources)
  expect(encoded).toHaveLength(114)
  expect(encoded.startsWith('0100000afc80')).toBe(true)
  expect(encoded.endsWith('000000010001000001')).toBe(true)
  for (const patch of [{outFrame:720001},{startFrame:1},{gainQ16:2**32},{inFrame:0.5}]) {
    expect(() => encodeRecipe(720000, [track,track,{...track,...patch}], sources)).toThrow()
  }
})

test('invalid replacements never overwrite validated PCM, reattachments recheck bytes', async () => {
  const source = await storeSource(wav('drums'))
  expect(source.digest).toBe(sources[0].digest)
  expect(source.frames).toBe(720000)
  const row = await db.sources.get(source.digest)
  expect(row!.blob.size).toBe(1440000)
  await expect(storeSource(wav('bass'), source.digest)).rejects.toThrow()
  await expect(storeSource(wav('mix'))).rejects.toThrow()
  await expect(storeSource(new File([new Uint8Array(4)],'bad.wav'))).rejects.toThrow()
  expect(await db.sources.count()).toBe(1)
  expect(Buffer.from((await loadSource(source.digest)).pcm).equals(source.pcm)).toBe(true)
  await db.sources.put({...row!,blob:new Blob([new Uint8Array(1440000)])})
  await expect(loadSource(source.digest)).rejects.toThrow()
})

test('oversized source fails before reading', async () => {
  const read = vi.fn()
  await expect(importMonoFile({size:40 * 1024 * 1024 + 1,arrayBuffer:read} as unknown as File)).rejects.toThrow()
  expect(read).not.toHaveBeenCalled()
})
