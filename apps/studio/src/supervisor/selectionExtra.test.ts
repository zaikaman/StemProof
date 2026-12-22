import { readFileSync } from 'node:fs'
import { afterEach, expect, test, vi } from 'vitest'
import { initSync } from '@stemproof/generated/stemproof.js'
import type { Listing } from '../catalog/arrangement'
import type { Session } from '../audio/arrange'

initSync({ module: readFileSync('generated/stemproof_bg.wasm') })

const controls = vi.hoisted(() => ({
  listings: vi.fn(),
  preview: vi.fn(),
}))

vi.mock('../catalog/arrangement', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../catalog/arrangement')>()),
  listings: controls.listings,
  preview: controls.preview,
}))

import { materialize, recheck } from './selection'

afterEach(() => vi.clearAllMocks())

const listing = {
  id: 'listing-1',
  title: 'Drums',
  artistName: 'Artist',
  tags: ['Pack: Test'],
  frames: 48000,
  channels: 1,
  grantSignature: 'sig-1',
  grant: {
    networkId: 'n', checkout: 'c', nativeSac: 's', source: 'source-1', musician: 'm', payee: 'p',
    minPrice: '1', validFrom: '0', validUntil: '9999999999', useCode: 1, allowedFlags: 895,
    agreementDigest: 'd', slot: 0,
  },
  agreement: 'terms',
} as unknown as Listing

test('recheck accepts unchanged listings and rejects missing, changed or expired grants', async () => {
  const useAt = String(Math.floor(Date.now() / 1000) + 1000)
  controls.listings.mockResolvedValue([listing])
  await expect(recheck([listing], useAt)).resolves.toBeUndefined()
  controls.listings.mockResolvedValue([])
  await expect(recheck([listing], useAt)).rejects.toThrow('Drums changed or expired')
  controls.listings.mockResolvedValue([{ ...listing, grantSignature: 'sig-2' }])
  await expect(recheck([listing], useAt)).rejects.toThrow('Drums changed or expired')
  controls.listings.mockResolvedValue([{ ...listing, active: false }])
  await expect(recheck([listing], useAt)).rejects.toThrow('Drums changed or expired')
})

test('materialize reuses matching previews, fetches others and honors abort', async () => {
  const existingSource = { id: 'pcm-1', name: 'old', channels: 1, frames: 100, pcm: new Uint8Array(2), listing }
  const previous = { sources: [existingSource], tracks: [], clips: [] } as unknown as Session
  controls.preview.mockResolvedValue({ id: 'pcm-new', name: 'new', channels: 1, frames: 100, pcm: new Uint8Array(2), listing })
  const option = {
    rows: [listing],
    clips: [{ source: 0, track: 0, start: 0, from: 0, to: 100 }],
    price: 1n,
    score: 0,
  }
  const signal = new AbortController().signal
  const reused = await materialize(option, signal, previous)
  expect(reused.sources[0]).toBe(existingSource)
  expect(controls.preview).not.toHaveBeenCalled()
  expect(reused.clips).toEqual(option.clips)

  const fresh = await materialize(option, signal)
  expect(controls.preview).toHaveBeenCalledWith(listing, signal)
  expect(fresh.sources[0]?.id).toBe('pcm-new')

  const aborted = new AbortController()
  aborted.abort()
  await expect(materialize(option, aborted.signal)).rejects.toMatchObject({ name: 'AbortError' })
})
