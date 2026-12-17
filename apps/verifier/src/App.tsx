import { lazy, Suspense } from 'react'
import { WorkspaceShellSkeleton } from '@stemproof/ui'
import { Review } from './Review'

const Listening = lazy(() => import('./Listening').then((m) => ({ default: m.Listening })))

export function App({ example = false, brief = false } = {}) {
  return example ? (
    <Suspense fallback={<WorkspaceShellSkeleton route="listen" />}>
      <Listening />
    </Suspense>
  ) : (
    <Review brief={brief} />
  )
}
