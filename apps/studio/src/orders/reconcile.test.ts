import { expect, test } from 'vitest'
import { decide } from './reconcile'

const absent = {state:'absent',closeTime:100} as const
const sent = {maxTime:'100',outcome:'unknown',resumable:false} as const

test('missing history, archived or conflicting markers never imply failure', () => {
  expect(decide([sent],absent)).toBe('reconciling')
  expect(decide([sent],{state:'unknown'})).toBe('reconciling')
  expect(decide([sent],{state:'conflict'})).toBe('reconciling')
  expect(decide([],{state:'matching',ledger:1})).toBe('reconciling')
  expect(decide([{...sent,outcome:'failed'}],{state:'unknown'})).toBe('reconciling')
})

test('only conclusive exclusions across all attempts allow retry', () => {
  expect(decide([sent],{...absent,closeTime:101})).toBe('failed')
  expect(decide([{...sent,outcome:'failed'}],absent)).toBe('failed')
  expect(decide([sent,{...sent,outcome:'failed'}],absent)).toBe('reconciling')
  expect(decide([{...sent,outcome:'failed'}, {...sent,resumable:true}],absent)).toBe('signed_unsent')
  const confirmed = {...sent,outcome:'confirmed',ledger:5} as const
  for (const result of [absent,{state:'unknown'},{state:'conflict'},{state:'matching',ledger:6}] as const)
    expect(decide([confirmed],result)).toBe('reconciling')
  expect(decide([confirmed,{...sent,outcome:'failed'}],{state:'matching',ledger:5})).toBe('paid')
  expect(decide([{...sent,outcome:'confirmed'},{...sent,outcome:'confirmed'}],absent)).toBe('reconciling')
})
