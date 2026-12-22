import { afterEach, expect, test, vi } from 'vitest'
import { downloadBytes } from './download'

const digest = 'a'.repeat(64)
const txHash = 'b'.repeat(64)

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('downloads private WAV and backup files through temporary links', () => {
  const clicks = vi.fn()
  const links: Array<{ href: string; download: string; click: () => void }> = []
  const revoke = vi.fn()
  const blobs: Blob[] = []
  const createObjectURL = vi.fn((blob: Blob) => {
    blobs.push(blob)
    return 'blob:' + blobs.length
  })
  vi.stubGlobal('document', {
    createElement: vi.fn(() => {
      const link = { href: '', download: '', click: () => clicks() }
      links.push(link)
      return link
    }),
  })
  vi.stubGlobal('URL', { createObjectURL, revokeObjectURL: revoke })
  vi.useFakeTimers()

  downloadBytes(txHash, digest, 'private', new Uint8Array([1, 2]))
  expect(clicks).toHaveBeenCalledTimes(1)
  expect(links[0]!.download).toContain(txHash.slice(0, 8))
  expect(links[0]!.href).toBe('blob:1')
  expect(blobs[0]!.type).toBe('audio/wav')

  downloadBytes(txHash, digest, 'backup', new Uint8Array([3, 4]))
  expect(links[1]!.href).toBe('blob:2')
  expect(blobs[1]!.type).toBe('application/octet-stream')

  vi.advanceTimersByTime(10000)
  expect(revoke).toHaveBeenCalledWith('blob:1')
  expect(revoke).toHaveBeenCalledWith('blob:2')
})

test('rejects an invalid edition fingerprint before touching the DOM', () => {
  const createElement = vi.fn()
  vi.stubGlobal('document', { createElement })
  expect(() => downloadBytes(txHash, 'not-a-fingerprint', 'private', new Uint8Array([1])))
    .toThrow('Invalid edition fingerprint.')
  expect(createElement).not.toHaveBeenCalled()
})
