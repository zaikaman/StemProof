import { lazy, Suspense } from 'react'
import { WorkspaceShellSkeleton } from '@stemproof/ui'

const StudioHost = lazy(() =>
  import('@stemproof/studio-host').then((m) => ({
    default: m.StudioHost ?? (() => null),
  })),
)
const VerifierApp = lazy(() =>
  import('./App').then((m) => ({
    default: m.App,
  })),
)

export default function Workspace({ route }: { route: 'studio' | 'listen' | 'brief' | 'verify' }) {
  return (
    <Suspense fallback={<WorkspaceShellSkeleton route={route} />}>
      {route === 'studio' && import.meta.env.STEMPROOF_SITE ? (
        <StudioHost />
      ) : (
        <VerifierApp key={route} example={route === 'listen'} brief={route === 'brief'} />
      )}
    </Suspense>
  )
}
