import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, test } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import { encodeRecipe } from '../audio/arrange'
import { draftIdentity, matchesOrder, versionChanges, versionStatus, workingDifference } from './versionStatus'
import type { Saved } from '../catalog/arrangement'
import type { ProducerReview } from '@stemproof/ui'
import type { Stored } from './projects'

beforeAll(() => {
  initSync({ module: readFileSync('generated/stemproof_bg.wasm') })
})

const session = (overrides: Record<string, unknown> = {}) => ({
  sources: [
    { id: 'src-0', name: 'Drums', channels: 1, frames: 100, listing: { id: 'list-0' } },
    { id: 'src-1', name: 'Bass', channels: 1, frames: 100, listing: { id: 'list-1' } },
    { id: 'src-2', name: 'Keys', channels: 1, frames: 100, listing: { id: 'list-2' } },
  ],
  tracks: [
    { gain: 65536, pan: 0, mute: false },
    { gain: 65536, pan: 0, mute: false },
    { gain: 65536, pan: 0, mute: false },
  ],
  clips: [
    { source: 0, track: 0, start: 0, from: 0, to: 100 },
    { source: 1, track: 1, start: 0, from: 0, to: 100 },
    { source: 2, track: 2, start: 0, from: 0, to: 100 },
  ],
  ...overrides,
})

const brief = { schema: 'stemproof/brief/1' as const, campaignId: 'c'.repeat(64), recipientId: 'd'.repeat(64), label: 'x', useCode: 1 as const, useAt: '200' }

function stored(overrides: Record<string, unknown> = {}): Stored {
  return {
    id: 'v1',
    parent: 'p1',
    name: 'Version 1',
    selected: 0,
    licensing: { client: 'Client', campaign: 'Campaign', ids: { campaignId: brief.campaignId, recipientId: brief.recipientId }, useAt: '200' },
    session: session(),
    revision: 1,
    updated: 1,
    ...overrides,
  } as unknown as Stored
}

function saved(overrides: Record<string, unknown> = {}): Saved {
  return {
    state: 'settled',
    brief,
    ids: ['list-0', 'list-1', 'list-2'],
    recipe: encodeRecipe(session() as never),
    txHash: 'tx',
    digest: 'digest',
    editionDigest: 'edition',
    ...overrides,
  } as unknown as Saved
}

function review(overrides: Record<string, unknown> = {}): ProducerReview {
  return {
    id: 'review-1',
    projectTitle: 'Mix',
    campaignLabel: 'Campaign',
    expiresAt: '2026-01-01T00:00:00Z',
    status: 'approved',
    decidedAt: '2026-01-01T00:00:00Z',
    decisionVersionId: 'decision-1',
    decisionAuthor: 'Client',
    decisionNote: null,
    deliveryVersionId: null,
    deliverableAllowed: false,
    txHash: 'tx',
    versions: [{ id: 'decision-1', label: 'Draft', notes: '', durationSeconds: 1, versionNumber: 1, sourceProject: 'p1', sourceVersion: 'v1', draftDigest: draftIdentity(stored()) }],
    decisions: [{ status: 'approved', versionId: 'decision-1', decidedAt: '2026-01-01T00:00:00Z', authorName: 'Client', note: '', previewHash: null, receipt: { event: { reviewId: 'review-1', versionId: 'decision-1' } } }],
    comments: [],
    commentCount: 0,
    revoked: false,
    ...overrides,
  } as unknown as ProducerReview
}

describe('version identity and changes', () => {
  test('hashes the draft sources, recipe and campaign scope', () => {
    const first = draftIdentity(stored())
    expect(first).toMatch(/^[a-f0-9]{64}$/)
    expect(draftIdentity(stored())).toBe(first)
    expect(draftIdentity(stored({ licensing: { client: 'C', campaign: 'C', brief: { ...brief, campaignId: 'e'.repeat(64) } } }))).not.toBe(first)
    expect(draftIdentity({ session: session(), licensing: { client: '', campaign: '' } } as never)).toMatch(/^[a-f0-9]{64}$/)
  })

  test('describes differences from the previous version', () => {
    const row = stored()
    expect(versionChanges(row)).toBe('First saved version')
    expect(versionChanges(row, stored())).toBe('Same as previous version')
    expect(versionChanges(row, stored({ session: session({ tracks: [] }), licensing: { client: 'Other', campaign: 'x' } })))
      .toBe('Changed · Channels, Brief')
    expect(versionChanges(row, stored({ session: session({ sources: [], clips: [] }) }))).toBe('Changed · Recordings, Clips')
  })
})

describe('order matching and status', () => {
  test('matches settled orders by campaign, recipe and recordings', () => {
    const order = saved()
    const recordings = ['list-0', 'list-1', 'list-2']
    const recipe = encodeRecipe(session() as never)
    const licensing = stored().licensing
    expect(matchesOrder(licensing, recordings, recipe, order)).toBe(true)
    expect(matchesOrder({ ...licensing, brief }, ['list-0', 'list-1', 'list-2'], recipe, order)).toBe(true)
    expect(matchesOrder(licensing, recordings, recipe, saved({ state: 'pending' }))).toBe(false)
    expect(matchesOrder(licensing, recordings, recipe, saved({ brief: { ...brief, campaignId: 'e'.repeat(64) } }))).toBe(false)
    expect(matchesOrder(licensing, recordings, recipe, saved({ brief: { ...brief, recipientId: 'e'.repeat(64) } }))).toBe(false)
    expect(matchesOrder({ ...licensing, useAt: '201' }, recordings, recipe, order)).toBe(false)
    expect(matchesOrder(licensing, recordings, new Uint8Array(1), order)).toBe(false)
    expect(matchesOrder(licensing, recordings.slice(0, 2), recipe, order)).toBe(false)
    expect(matchesOrder(licensing, [undefined, 'list-1', 'list-2'], recipe, order)).toBe(false)
    expect(matchesOrder({ client: '', campaign: '' }, recordings, recipe, order)).toBe(false)
  })

  test('reports invalid recipes', () => {
    const row = stored({ session: session({ clips: [{ source: 0, track: 0, start: 0, from: 0, to: 100, fadeIn: 50, fadeOut: 50 }] }) })
    expect(versionStatus(row, [], [])).toBe('Check clip times before comparing licenses and approvals.')
    expect(workingDifference({ session: row.session, licensing: row.licensing } as never, saved())).toBe('Check the clip times')
  })

  test('prefers the latest valid delivery or listening approval', () => {
    const row = stored()
    const order = saved()
    const listening = review()
    expect(versionStatus(row, [order], [listening])).toBe('Approved · listening draft · Matching settled license')
    expect(versionStatus(row, [], [listening])).toBe('Approved · listening draft · No matching settled order here')
    expect(versionStatus(row, [order], [])).toBe('Approval unknown · Matching settled license')

    const delivery = review({
      decisionVersionId: 'decision-1',
      deliveryVersionId: 'decision-1',
      deliverableAllowed: true,
      decidedAt: '2026-01-02T00:00:00Z',
      decisions: [{ status: 'approved', versionId: 'decision-1', decidedAt: '2026-01-02T00:00:00Z', authorName: 'Client', note: '', previewHash: null, receipt: { event: { reviewId: 'review-1', versionId: 'decision-1', orderDigest: order.digest, editionDigest: order.editionDigest } } }],
    })
    expect(versionStatus(row, [order], [delivery, listening])).toBe('Approved · delivery · Matching settled license')
    expect(versionStatus(row, [order], [review({
      decisionVersionId: 'decision-1',
      deliveryVersionId: 'decision-1',
      deliverableAllowed: false,
      decisions: delivery.decisions,
    })])).toBe('Approval unknown · Matching settled license')
    expect(versionStatus(row, [order], [review({ decisionVersionId: null })])).toBe('Approval unknown · Matching settled license')
    expect(versionStatus(row, [order], [review({ decisions: undefined })])).toBe('Approval unknown · Matching settled license')
    expect(versionStatus(row, [order], [review({
      decisions: [{ status: 'approved', versionId: 'decision-1', decidedAt: '2026-01-01T00:00:00Z', authorName: 'Client', note: '', previewHash: null, receipt: { event: { reviewId: 'wrong', versionId: 'decision-1' } } }],
    })])).toBe('Approval unknown · Matching settled license')
  })

  test('explains differences from a purchase order', () => {
    const row = stored()
    const order = saved()
    const project = { session: row.session, licensing: row.licensing }
    expect(workingDifference(project as never, order)).toBe('Matches purchased edition')
    expect(workingDifference({ ...project, session: session({ sources: row.session.sources.map((s, i) => i === 0 ? { ...s, listing: { id: 'changed' } } : s) }) } as never, order)).toBe('Recordings changed')
    expect(workingDifference({ ...project, session: session({ tracks: [{ gain: 1, pan: 0, mute: false }] }) } as never, order)).toBe('Mix edits changed')
    expect(workingDifference({ ...project, licensing: { client: '', campaign: '' } } as never, order)).toBe('Campaign identity unknown')
    expect(workingDifference({ ...project, licensing: { ...project.licensing, ids: { campaignId: 'z'.repeat(64), recipientId: brief.recipientId }, useAt: '200' } } as never, order)).toBe('Campaign changed')
    expect(workingDifference({ ...project, licensing: { ...project.licensing, ids: { campaignId: brief.campaignId, recipientId: 'z'.repeat(64) }, useAt: '200' } } as never, order)).toBe('Recipient changed')
    expect(workingDifference({ ...project, licensing: { client: '', campaign: '', ids: { campaignId: brief.campaignId, recipientId: brief.recipientId } } } as never, order)).toBe('Intended use time unknown')
    expect(workingDifference({ ...project, licensing: { ...project.licensing, useAt: '201', brief: undefined } } as never, order)).toBe('Intended use changed')
  })
})
