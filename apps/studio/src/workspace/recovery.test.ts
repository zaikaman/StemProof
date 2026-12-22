import { describe, expect, test } from 'vitest'
import type { Stem } from '../catalog/api'
import { availableStem, missingSlots, replaceMissingStems, resolveStems } from './recovery'
import type { Project } from './store'

const stem = (id: string, slot: number, active = true, frames = 100) => ({
  id,
  active,
  frames,
  grant: { slot },
}) as unknown as Stem

const project = (stemIds: [string, string, string]): Project => ({
  id: 'p1',
  title: 'Mix',
  clientName: '',
  campaignName: '',
  validFrom: '1',
  validUntil: '2',
  recutsAllowed: true,
  brief: null,
  stemIds,
  arrangement: {
    masterFrames: 400,
    tracks: [0, 1, 2].map(() => ({ inFrame: 0, outFrame: 100, startFrame: 0, gainQ16: 65536, mute: false })),
  },
  revision: 1,
  active: 1,
  createdAt: 1,
  updatedAt: 1,
})

describe('workspace stem recovery', () => {
  test('finds active recordings in their matching slots', () => {
    const catalog = [stem('a', 0), stem('b', 1, false), stem('c', 2), stem('wrong', 0)]
    const available = availableStem(['a', 'b', 'c'], catalog)
    expect(available.map(s => s?.id)).toEqual(['a', undefined, 'c'])
    expect(missingSlots(['a', 'b', 'c'], catalog)).toEqual([1])
    expect(missingSlots(['x', 'b', 'c'], catalog)).toEqual([0, 1])
    expect(() => resolveStems(['a', 'b', 'c'], catalog)).toThrow('The saved Bass recording is unavailable.')
    expect(() => resolveStems(['x', 'y', 'z'], catalog)).toThrow('Drums and Bass and Keys')
    expect(resolveStems(['a', 'b', 'c'], [stem('a', 0), stem('b', 1), stem('c', 2)]).map(s => s.id))
      .toEqual(['a', 'b', 'c'])
  })

  test('replaces only the selected slots and keeps other tracks', () => {
    const current = project(['a', 'b', 'c'])
    expect(replaceMissingStems(current, {})).toEqual(current)

    const next = replaceMissingStems(current, { 1: stem('b2', 1, true, 250) })
    expect(next.stemIds).toEqual(['a', 'b2', 'c'])
    expect(next.arrangement.tracks[1]!.outFrame).toBe(250)
    expect(next.arrangement.tracks[0]).toEqual(current.arrangement.tracks[0])
    expect(next.arrangement.masterFrames).toBe(400)

    expect(() => replaceMissingStems(current, { 0: stem('wrong', 1) }))
      .toThrow('Choose a Drums recording for the Drums slot.')
    expect(() => replaceMissingStems(current, { 2: stem('a', 2) }))
      .toThrow('Choose a different recording for the Keys slot.')
  })
})
