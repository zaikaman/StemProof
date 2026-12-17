import { expect, test } from 'vitest'
import { reminder } from './reviewDecision'

test('uses the earliest exclusive grant end and one reminder', () => {
  const day = 86400
  const ends = [52 * day, 40 * day, 45 * day]
  expect(reminder(ends, 9 * day)).toBeUndefined()
  for (const days of [30, 7, 1, 0]) {
    expect(reminder(ends, (40 - days) * day)).toEqual({ slot: 1, end: 40 * day, days })
  }
  expect(reminder(ends, 40 * day - 1)?.days).toBe(1)
  expect(reminder([], 0)).toBeUndefined()
})
