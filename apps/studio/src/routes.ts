import type { PageSkeletonVariant } from '@stemproof/ui'

export type AppView =
  | 'supervisor'
  | 'campaigns'
  | 'projects'
  | 'library'
  | 'marketplace'
  | 'studio'
  | 'publish'
  | 'dashboard'
  | 'orders'
  | 'editor'

export function viewFromHash(hash: string): AppView {
  const clean = (hash.split('?')[0] ?? hash).toLowerCase()
  if (clean === '#supervisor') return 'supervisor'
  if (clean === '#campaigns') return 'campaigns'
  if (clean === '#projects') return 'projects'
  if (clean === '#library') return 'library'
  if (clean === '#marketplace') return 'marketplace'
  if (clean === '#publish') return 'publish'
  if (clean === '#dashboard') return 'dashboard'
  if (clean === '#orders') return 'orders'
  if (clean === '#editor') return 'editor'
  return 'studio'
}

export function routeMetaFromHash(hash: string): {
  view: AppView
  nav: string
  skeleton: PageSkeletonVariant
  requiresSync: boolean
} {
  const view = viewFromHash(hash)
  const params = new URLSearchParams(hash.split('?')[1])
  const nav = view === 'editor' || view === 'orders' ? 'studio' : view
  let skeleton: PageSkeletonVariant = 'workspace'
  if (view === 'campaigns' || view === 'projects' || view === 'marketplace') {
    skeleton = 'projects'
  } else if (view === 'library' || view === 'dashboard' || view === 'orders') {
    skeleton = 'panel'
  }
  const requiresSync =
    view === 'studio' ||
    view === 'projects' ||
    view === 'campaigns' ||
    view === 'supervisor' ||
    (view === 'marketplace' && params.has('browse'))
  return { view, nav, skeleton, requiresSync }
}
