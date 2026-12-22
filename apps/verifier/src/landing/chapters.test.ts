import { expect, test } from 'vitest'
import { campaignResult, chapters, instruments, lastChapter, payouts, total } from './chapters'

test('landing chapters expose the story order and historical payouts', () => {
  expect(chapters).toHaveLength(10)
  expect(lastChapter).toBe(9)
  expect(instruments).toEqual(['Drums', 'Bass', 'Keys'])
  expect(payouts).toEqual([2, 3, 4])
  expect(total).toBe(9)
  expect(campaignResult('A')).toContain('Spring')
  expect(campaignResult('B')).toContain('Winter')
})
