// @vitest-environment happy-dom
import { beforeEach, expect, test } from 'vitest'
import { reviewData, reviewKey, saveReview, selectReviewCache } from './reviewCache'

beforeEach(() => {
  window.localStorage.clear()
  selectReviewCache('')
})

test('stores reviews under the selected scope and dispatches change events', () => {
  let events = 0
  const listener = () => { events++ }
  window.addEventListener('stemproof-preferences', listener)
  try {
    selectReviewCache(':account-1')
    const id = 'read-123e4567-e89b-12d3-a456-426614174000'
    expect(reviewKey(id)).toBe(':account-1stemproof-review-' + id)
    saveReview(id, '{"status":"approved"}')
    expect(window.localStorage.getItem(':account-1stemproof-review-' + id)).toBe('{"status":"approved"}')
    expect(events).toBe(1)
    expect(reviewData(':account-1')).toEqual([[id, '{"status":"approved"}']])
  } finally {
    window.removeEventListener('stemproof-preferences', listener)
  }
})

test('lists valid scoped review records only', () => {
  const first = 'read-123e4567-e89b-12d3-a456-426614174000'
  const second = 'read-123e4567-e89b-12d3-a456-426614174001'
  window.localStorage.setItem(':astemproof-review-' + first, 'one')
  window.localStorage.setItem(':astemproof-review-' + second, 'two')
  window.localStorage.setItem(':astemproof-review-not-a-read', 'ignored')
  window.localStorage.setItem(':bstemproof-review-' + second, 'other')
  window.localStorage.setItem('unrelated', 'x')
  expect(reviewData(':a')).toEqual([
    [first, 'one'],
    [second, 'two'],
  ])
  expect(reviewData('')).toEqual([])
})
