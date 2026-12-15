import type { Policy } from '@stemproof/stellar'
import type { Round } from '../offers/ConsentBoard'
import { db, orderKey } from './db'
import { randomId, type Project } from './project'

export interface Draft {
  mix?: import('./project').Arrangement | undefined
  clientUseTime?: string
  setupOnly?: boolean
  title?: string
  project: Project
  digests: string[]
  round?: Round
}

function prefix(policy: Policy) {
  return [policy.epoch, policy.checkout, policy.policyId, ''].join('/')
}

function key(policy: Policy, project: Project) {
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
