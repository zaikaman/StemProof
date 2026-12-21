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

const ClientReview = lazy(() => import('./ClientReview'))
const Developers = lazy(() => import('./Developers'))

export default function Workspace({ route, token }: { token: string; route: 'review' | 'studio' | 'listen' | 'brief' | 'verify' | 'developers' }) {
  if (route === 'developers') return <Developers />
  if (route === 'review') return <ClientReview key={token} token={token} />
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
