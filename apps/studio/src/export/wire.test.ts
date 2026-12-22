import { describe, expect, it, vi } from 'vitest'
import { encode, bytes, hex, unhex, reason, now, parts } from './wire'

describe('exchange wire helpers', () => {
  it('encodes bounded JSON and hex pairs', () => {
    expect(parts).toEqual(['drums', 'bass', 'keys'])
    expect(encode({ a: 1 })).toBe('{"a":1}')
    expect(new TextDecoder().decode(bytes({ a: 1 }))).toBe('{"a":1}')
    expect(() => encode({ a: 'x'.repeat(128 * 1024) })).toThrow(/128 KiB/)
    expect(hex(new Uint8Array([0, 15, 255]))).toBe('000fff')
    expect(Array.from(unhex('000fff', 3))).toEqual([0, 15, 255])
    expect(() => unhex('xyz', 3)).toThrow(/Invalid hexadecimal/)
    expect(() => unhex('00', 2)).toThrow(/Invalid hexadecimal/)
    expect(() => unhex('AA', 1)).toThrow(/Invalid hexadecimal/)
    expect(() => unhex(1 as never, 1)).toThrow(/Invalid hexadecimal/)
  })

  it('returns a unix timestamp in seconds', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    expect(now()).toBe(Math.floor(Date.now() / 1000))
    vi.useRealTimers()
  })

  it('turns errors into readable messages', () => {
    expect(reason(new Error('boom'))).toBe('boom')
    expect(reason('nope')).toBe('Invalid exchange data. Check fields, amounts, addresses and arrangement.')
    expect(reason(null)).toBe('Invalid exchange data. Check fields, amounts, addresses and arrangement.')
  })
})
