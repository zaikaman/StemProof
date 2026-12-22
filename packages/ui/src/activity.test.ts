import { expect, test, vi } from 'vitest'
import { activity, recordAction } from './activity'

test('recordAction stores the latest navigation hint for each task', () => {
  vi.useFakeTimers()
  try {
    vi.setSystemTime(1700000000000)
    recordAction('request', 'Master A')
    expect(activity.request).toEqual({ label: 'Master A', at: 1700000000000 })
    expect(activity.verification).toBeUndefined()

    vi.setSystemTime(1700000005000)
    recordAction('verification', 'Review report')
    expect(activity.verification).toEqual({ label: 'Review report', at: 1700000005000 })

    recordAction('request', 'Master B')
    expect(activity.request).toEqual({ label: 'Master B', at: 1700000005000 })
  } finally {
    vi.useRealTimers()
  }
})
