import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { reviewStatus, type ProducerReview } from '@stemproof/ui'
import type { Saved } from '../catalog/arrangement'
import { encodeRecipe } from '../audio/arrange'
import type { Project, Stored } from './projects'

// Producer navigation binds the render to a campaign without exposing client names.
export function draftIdentity({ session, licensing }: Pick<Project | Stored, 'session' | 'licensing'>) {
  const scope = licensing.brief ?? licensing.ids
  const identity = JSON.stringify([
    session.sources.map((s) => s.id),
    Array.from(encodeRecipe(session)),
    scope?.campaignId,
    scope?.recipientId,
    licensing.brief?.useAt ?? licensing.useAt,
  ])
  return bytesToHex(sha256(new TextEncoder().encode(identity)))
}

export function versionChanges(row: Stored, previous?: Stored) {
  if (!previous) return 'First saved version'
  const differences = [
    ['Recordings', row.session.sources.map((s) => s.id), previous.session.sources.map((s) => s.id)],
    ['Channels', row.session.tracks, previous.session.tracks],
    ['Clips', row.session.clips, previous.session.clips],
    ['Brief', row.licensing, previous.licensing],
  ]
    .filter(([, a, b]) => JSON.stringify(a) !== JSON.stringify(b))
    .map(([name]) => name)
  return differences.length ? 'Changed · ' + differences.join(', ') : 'Same as previous version'
}

export function matchesOrder(
  { brief, ids, useAt }: Stored['licensing'],
  recordings: (string | undefined)[],
  recipe: Uint8Array,
  order: Saved,
) {
  const scope = brief ?? ids
  const intended = brief?.useAt ?? useAt
  return (
    order.state === 'settled' &&
    scope?.campaignId === order.brief.campaignId &&
    scope.recipientId === order.brief.recipientId &&
    (!intended || order.brief.useAt === intended) &&
    recipe.length === order.recipe.length &&
    recipe.every((n, i) => n === order.recipe[i]) &&
    order.ids.length === recordings.length &&
    recordings.every((id, i) => id !== undefined && id === order.ids[i])
  )
}

export function versionStatus(row: Stored, orders: Saved[], reviews: ProducerReview[]) {
  let recipe: Uint8Array
  try {
    recipe = encodeRecipe(row.session)
  } catch {
    return 'Check clip times before comparing licenses and approvals.'
  }
  const recordings = row.session.sources.map((s) => s.listing?.id)
  const licenses = orders.filter((order) => matchesOrder(row.licensing, recordings, recipe, order))
  const identity = draftIdentity(row)
  const decisions = reviews
    .filter((r) => {
      const event = r.decisions?.at(-1)?.receipt?.event
      if (!r.decisionVersionId || !event || event.reviewId !== r.id || event.versionId !== r.decisionVersionId)
        return false
      if (r.deliveryVersionId) {
        return (
          r.deliverableAllowed &&
          licenses.some(
            (o) =>
              o.txHash === r.txHash &&
              o.digest === event.orderDigest &&
              o.editionDigest === event.editionDigest &&
              !!event.editionDigest,
          ) &&
          r.decisionVersionId === r.deliveryVersionId
        )
      }
      const version = r.versions.find((v) => v.id === r.decisionVersionId)
      return (
        version?.sourceProject === row.parent && version.sourceVersion === row.id && version.draftDigest === identity
      )
    })
    .sort((a, b) => Date.parse(b.decidedAt!) - Date.parse(a.decidedAt!))
  const latest = decisions[0]
  const decision = latest
    ? reviewStatus[latest.status] + (latest.deliveryVersionId ? ' · delivery' : ' · listening draft')
    : 'Approval unknown'
  const license = licenses.length ? 'Matching settled license' : 'No matching settled order here'
  return decision + ' · ' + license
}

export function workingDifference({ session, licensing }: Pick<Project, 'session' | 'licensing'>, order: Saved) {
  const ids = session.sources.map((s) => s.listing?.id)
  if (ids.length !== order.ids.length || ids.some((id, i) => id !== order.ids[i])) return 'Recordings changed'
  try {
    const recipe = encodeRecipe(session)
    if (recipe.length !== order.recipe.length || recipe.some((b, i) => b !== order.recipe[i]))
      return 'Mix edits changed'
  } catch {
    return 'Check the clip times'
  }
  const scope = licensing.brief ?? licensing.ids
  if (!scope) return 'Campaign identity unknown'
  if (scope.campaignId !== order.brief.campaignId) return 'Campaign changed'
  if (scope.recipientId !== order.brief.recipientId) return 'Recipient changed'
  const use = licensing.brief?.useAt ?? licensing.useAt
  if (!use) return 'Intended use time unknown'
  return use === order.brief.useAt ? 'Matches purchased edition' : 'Intended use changed'
}
