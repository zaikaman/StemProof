import { monoWav } from '@stemproof/generated/stemproof.js'
import { storeSource } from '../media/sourceStore'
import type { Policy } from '@stemproof/stellar'
import type { Round } from '../offers/ConsentBoard'
import { db, orderKey } from './db'
import { createProject, randomId, type Project } from './project'

export interface Draft {
  mix?: import('./project').Arrangement | undefined
  clientUseTime?: string
  setupOnly?: boolean
  title?: string
  project: Project
  digests: string[]
  round?: Round
}

// Only reusable audio and arrangement data cross into a new licensing decision.
export function copyDraft(source: Draft): Draft {
  return {
    title: source.title ?? '',
    project: createProject(),
    digests: [...source.digests],
    mix: structuredClone(source.mix ?? source.project.recipe ?? undefined),
    setupOnly: true,
  }
}

function prefix(policy: Policy) {
  return [policy.epoch, policy.checkout, policy.policyId, ''].join('/')
}

export function key(policy: Policy, project: Project) {
  return prefix(policy) + project.orderId
}

export async function listDrafts(policy: Policy) {
  const drafts = await db.projects.where('key').startsWith(prefix(policy)).reverse().sortBy('updatedAt')
  const orders = await db.orders.bulkGet(
    drafts.map((row) => checkoutKey(policy, (row.data as Draft).project)),
  )
  return drafts.map((row, i) => ({ ...row, status: orders[i]?.status }))
}

function checkoutKey(policy: Policy, project: Project) {
  return orderKey({ profile: policy.epoch, purchase: { ...project, checkout: policy.checkout } })
}

// Keep the signed purchase immutable. A changed order starts with no quotes
// or signatures, even when the original files and campaign are unchanged.
export function revisedDraft(policy: Policy, draft: Draft, revision: number): Promise<Draft> {
  return db.transaction('r', db.projects, db.orders, async () => {
    const saved = await db.projects.get(key(policy, draft.project))
    const order = await db.orders.get(checkoutKey(policy, draft.project))
    if (saved?.updatedAt !== revision || order?.status !== 'failed')
      throw Error('Reopen the project and resolve all previous attempts before revising.')
    return {
      ...(draft.clientUseTime ? { clientUseTime: draft.clientUseTime } : {}),
      ...(draft.title ? { title: draft.title } : {}),
      project: { ...draft.project, orderId: randomId() },
      digests: draft.digests,
    }
  })
}

export async function ensureEditable(policy: Policy, project: Project, revision?: number) {
  if (await db.orders.get(checkoutKey(policy, project))) {
    throw new Error('This order already entered checkout. Resume it in order history.')
  }
  if (
    revision !== undefined &&
    ((await db.projects.get(key(policy, project)))?.updatedAt ?? 0) !== revision
  ) {
    throw new Error('Project changed in another tab. Reopen the saved draft.')
  }
}

// Use a revision check to reject a stale tab even when two writes occur in one millisecond.
export async function saveDraft(policy: Policy, draft: Draft, revision: number) {
  const id = key(policy, draft.project)
  return db.transaction('rw', db.projects, db.orders, async () => {
    await ensureEditable(policy, draft.project, revision)
    const updatedAt = Math.max(Date.now(), revision + 1)
    await db.projects.put({ key: id, profile: policy.epoch, updatedAt, data: draft })
    return updatedAt
  })
}

// Keep the metadata length explicit. Only canonical PCM goes into a private snapshot.
export async function packDraft(policy: Policy, draft: Draft, scope: string, revision: number) {
  const recordings = await Promise.all(
    draft.digests.map(async (digest) => {
      const row = await db.sources.get(digest)
      if (!row) throw Error('Reattach all three recordings before syncing.')
      return row.blob
    }),
  )
  if (recordings.length !== 3) throw Error('Save all three recordings before syncing.')
  const header = new TextEncoder().encode(
    JSON.stringify({
      scope,
      revision,
      policy: prefix(policy),
      draft,
      sizes: recordings.map((b) => b.size),
    }),
  )
  const size = new Uint8Array(4)
  new DataView(size.buffer).setUint32(0, header.length)
  return new Uint8Array(await new Blob([size, header, ...recordings]).arrayBuffer())
}

export async function unpackDraft(policy: Policy, bytes: Uint8Array, scope: string, revision: number) {
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0)
  const header = JSON.parse(new TextDecoder().decode(bytes.slice(4, size + 4)))
  const draft: Draft = header.draft
  if (
    header.scope !== scope ||
    header.revision !== revision ||
    header.policy !== prefix(policy) ||
    !/^[0-9a-f]{64}$/.test(draft.project.orderId) ||
    draft.digests.length !== 3 ||
    new Set(draft.digests).size !== 3 ||
    header.sizes.length !== 3
  )
    throw Error('Check the account, project, version and reviewed policy.')
  let offset = size + 4
  for (const [i, digest] of draft.digests.entries()) {
    const length = header.sizes[i]
    if (!Number.isSafeInteger(length) || length <= 0 || length % 2 || length > 2880000)
      throw Error('Invalid audio length.')
    const wav = monoWav(bytes.slice(offset, offset + length))
    await storeSource(new File([wav.slice()], 'source.wav'), digest)
    offset += length
  }
  if (offset !== bytes.length) throw Error('Incomplete project. Retry the download.')
  return draft
}
