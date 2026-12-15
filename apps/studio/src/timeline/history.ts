import type { Arrangement } from '../orders/project'
export const same = (a: Arrangement, b: Arrangement) => JSON.stringify(a) === JSON.stringify(b)

export function history() {
  const past: Arrangement[] = [],
    future: Arrangement[] = []
  let start: Arrangement | undefined
  function push(r: Arrangement) {
    past.push(r)
    if (past.length > 100) past.shift()
    future.length = 0
  }
  return {
    begin(r: Arrangement) {
      start ??= r
    },
    record(r: Arrangement) {
      if (!start) push(r)
    },
    end(r: Arrangement) {
      if (start && !same(start, r)) push(start)
      start = undefined
    },
    step(r: Arrangement, forward: boolean) {
      const next = (forward ? future : past).pop()
      if (next) (forward ? past : future).push(r)
      return next
    },
    status: () => ({ canUndo: !!past.length, canRedo: !!future.length }),
  }
}
