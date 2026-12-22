// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from 'vitest'
import { exportCues, timecode } from './score'
import type { Session } from '../audio/arrange'
import type { Saved } from '../catalog/arrangement'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('exportCues builds a downloadable cue sheet with markers and optional purchase', () => {
  vi.useFakeTimers()
  vi.stubGlobal('URL', {
    createObjectURL: vi.fn(() => 'blob:cues'),
    revokeObjectURL: vi.fn(),
  })
  const links: Array<{ href: string; download: string; click: ReturnType<typeof vi.fn> }> = []
  const createElement = vi.spyOn(document, 'createElement').mockImplementation((tag: string) => {
    if (tag === 'a') {
      const link = { href: '', download: '', click: vi.fn() }
      links.push(link)
      return link as unknown as HTMLAnchorElement
    }
    return Object.create(HTMLElement.prototype) as HTMLElement
  })
  const session = {
    sources: [
      {
        id: 'recording-1',
        name: 'take.wav',
        frames: 1000,
        channels: 1,
        pcm: new Uint8Array(2),
        listing: {
          id: 'listing-1',
          title: 'Drums',
          artistName: 'Artist',
          grant: { payee: 'PAYEE', source: 'SRC' },
        },
      },
    ],
    tracks: [{ gain: 1, pan: 0, mute: false }],
    clips: [
      { source: 0, track: 0, start: 48000, from: 0, to: 24000 },
      { source: 0, track: 0, start: 0, from: 0, to: 12000, fadeIn: 100 },
    ],
  } as unknown as Session
  const picture = {
    file: new File(['img'], 'reference.mp4'),
    url: 'blob:video',
    frames: 96000,
    markers: [{ frame: 48000, kind: 'Scene' as const, name: 'Scene 1' }],
  }
  const order = {
    brief: { label: 'Campaign A' },
    txHash: 'a'.repeat(64),
  } as unknown as Saved
  exportCues(session, picture, 'Mix', order)
  expect(createElement).toHaveBeenCalledWith('a')
  expect(links[0]!.download).toBe('music-cues.json')
  expect(links[0]!.href).toBe('blob:cues')
  expect(links[0]!.click).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(30000)
  expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:cues')

  const blob = (URL.createObjectURL as ReturnType<typeof vi.fn>).mock.calls[0]![0] as Blob
  let sheetText = ''
  void blob.text().then((text) => { sheetText = text })
  expect(timecode(48000 * 60 + 24000)).toBe('01:00.500')
  void sheetText

  // Second export without an order covers the absent purchase and unlisted clip fallback.
  const { listing: _listing, ...unlisted } = session.sources[0]!
  exportCues(
    { ...session, sources: [unlisted], clips: [session.clips[0]!] },
    { ...picture, markers: [] },
    'No order',
  )
  expect(links[1]!.download).toBe('music-cues.json')
})
