import { describe, expect, it } from 'vitest'
import {
  formatUtcSeconds,
  formatUtcDate,
  unixSecondsToUtcInput,
  utcInputToUnixSeconds,
  formatCountdown,
} from './time'

describe('UTC formatting', () => {
  it('formats seconds, bigint and empty values', () => {
    expect(formatUtcSeconds(null)).toBe('Unavailable')
    expect(formatUtcSeconds(undefined)).toBe('Unavailable')
    expect(formatUtcSeconds('')).toBe('Unavailable')
    expect(formatUtcSeconds('not-a-number')).toBe('Unavailable')
    expect(formatUtcSeconds('1700000000')).toBe('2023-11-14 22:13:20 UTC')
    expect(formatUtcSeconds(1700000000n)).toBe('2023-11-14 22:13:20 UTC')
    expect(formatUtcSeconds('9007199254740993')).toBe('9007199254740993 Unix seconds')
    expect(formatUtcSeconds('99999999999999999999999')).toBe('99999999999999999999999 Unix seconds')
  })

  it('formats dates and keeps fallbacks intact', () => {
    expect(formatUtcDate('1700000000')).toBe('2023-11-14')
    expect(formatUtcDate(null)).toBe('Unavailable')
    expect(formatUtcDate('99999999999999999999999')).toBe('99999999999999999999999 Unix seconds')
  })

  it('converts between Unix seconds and datetime-local inputs', () => {
    expect(unixSecondsToUtcInput(undefined)).toBe('')
    expect(unixSecondsToUtcInput('')).toBe('')
    expect(unixSecondsToUtcInput('abc')).toBe('')
    expect(unixSecondsToUtcInput(-1)).toBe('')
    expect(unixSecondsToUtcInput(8640000000001)).toBe('')
    expect(unixSecondsToUtcInput('1700000000')).toBe('2023-11-14T22:13:20')
    expect(utcInputToUnixSeconds('')).toBe('')
    expect(utcInputToUnixSeconds('2023-11-14T22:13')).toBe('1699999980')
    expect(utcInputToUnixSeconds('2023-11-14T22:13:20')).toBe('1700000000')
    expect(utcInputToUnixSeconds('not-a-date')).toBe('')
    expect(utcInputToUnixSeconds('1969-12-31T23:59:59Z')).toBe('')
  })

  it('labels countdowns and expiry', () => {
    expect(formatCountdown('abc', 100)).toEqual({ expired: false, label: 'Unknown deadline' })
    expect(formatCountdown(100, 100)).toEqual({ expired: true, label: 'Expired' })
    expect(formatCountdown(50, 100)).toEqual({ expired: true, label: 'Expired' })
    expect(formatCountdown(String(100 + 90000), 100)).toEqual({ expired: false, label: '1d 1h remaining' })
    expect(formatCountdown(String(100 + 3700), 100)).toEqual({ expired: false, label: '1h 1m remaining' })
    expect(formatCountdown(String(100 + 65), 100)).toEqual({ expired: false, label: '1m 5s remaining' })
    expect(formatCountdown(String(100 + 5), 100)).toEqual({ expired: false, label: '5s remaining' })
  })
})
