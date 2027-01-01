import { lazy, Suspense, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'

import { applyStoredTheme, welcomeFromHome, WorkspaceShellSkeleton } from '@stemproof/ui'

import { COMPACT_QUERY, Landing } from './landing/Landing'
import { RecordSplit } from './landing/RecordSplit'

const loadWorkspace = () => import('./Workspace')
const Workspace = lazy(loadWorkspace)

type SiteRoute = 'landing' | 'review' | 'verify' | 'studio' | 'listen' | 'brief' | 'developers'

const studioHashes = new Set(['#supervisor', '#studio', '#projects', '#campaigns', '#library', '#marketplace', '#publish', '#dashboard', '#orders', '#editor'])

function baseHash(hash: string): string {
  return hash.split('?')[0] ?? hash
}

function routeFromHash(hash = location.hash): SiteRoute {
  const clean = baseHash(hash)
  if (import.meta.env.STEMPROOF_SITE && clean === '#developers') return 'developers'
  if (import.meta.env.STEMPROOF_SITE && (clean === '#listen' || clean === '#brief'))
    return clean.slice(1) as SiteRoute
  if (import.meta.env.STEMPROOF_SITE && clean.startsWith('#review/')) return 'review'
  if (clean === '#verify') return 'verify'
  if (import.meta.env.STEMPROOF_SITE && studioHashes.has(clean)) return 'studio'
  return 'landing'
}

const prefetched = new Set<string>()
function prefetchRoute(next: SiteRoute) {
  if (!import.meta.env.STEMPROOF_SITE || next === 'landing' || prefetched.has(next)) return
  prefetched.add(next)
  void loadWorkspace()
  if (next === 'review') return
  void import('@stemproof/wasm-source').then((m) => m.loadWasmModule()).catch(() => {})
  if (next === 'studio') {
    void import('@stemproof/studio-host').catch(() => {})
  } else {
    void import('./App').catch(() => {})
    if (next === 'listen') void import('./Listening').catch(() => {})
  }
}

function pageTitle(route: SiteRoute, hash: string): string {
  if (route === 'developers') return 'StemProof developers'
  if (route === 'review') return 'StemProof client review'
  if (route === 'verify') return 'StemProof verifier'
  if (route === 'listen') return 'StemProof guided demo'
  if (route === 'brief') return 'StemProof campaign brief'
  if (route === 'studio') {
    if (hash === '#supervisor') return 'StemProof Supervisor'
    if (hash === '#marketplace') return 'StemProof marketplace'
    if (hash === '#dashboard') return 'StemProof musician dashboard'
    if (hash === '#publish') return 'StemProof publish'
    if (hash === '#projects') return 'StemProof projects'
    if (hash === '#campaigns') return 'StemProof campaigns'
    if (hash === '#orders') return 'StemProof orders'
    if (hash === '#library') return 'StemProof purchased library'
    if (hash === '#editor') return 'StemProof editor'
    return 'StemProof studio'
  }
  return 'StemProof — Music licensing'
}

function Site() {
  const [route, setRoute] = useState<SiteRoute>(() => routeFromHash())
  const [hash, setHash] = useState(() => baseHash(location.hash))
  const [token, setToken] = useState(() => location.hash.slice(8))
  const [split, setSplit] = useState<'close' | 'open' | null>(null)
  useEffect(() => {
    function onHashChange() {
      const next = routeFromHash()
      if (route === 'landing') welcomeFromHome(location.hash)
      setHash(baseHash(location.hash))
      setToken(location.hash.slice(8))
      if (next !== 'landing') {
        applyStoredTheme()
        prefetchRoute(next)
      }
      const enteringOrLeavingHome = (route === 'landing') !== (next === 'landing')
      if (
        enteringOrLeavingHome &&
        !document.documentElement.classList.contains('still') &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches &&
        !matchMedia(COMPACT_QUERY).matches
      ) {
        setSplit('close')
        return
      }
      setSplit(null)
      setRoute(next)
      window.scrollTo(0, 0)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => window.removeEventListener('hashchange', onHashChange)
  }, [route])
  useEffect(() => {
    if (!import.meta.env.STEMPROOF_SITE || route !== 'landing') return
    const warm = (e: Event) => {
      const anchor = (e.target as Element | null)?.closest?.('a[href^="#"]')
      const href = anchor?.getAttribute('href')
      if (!href) return
      const target = routeFromHash(href)
      if (target !== 'landing') prefetchRoute(target)
    }
    document.addEventListener('pointerenter', warm, true)
    document.addEventListener('focusin', warm, true)
    return () => {
      document.removeEventListener('pointerenter', warm, true)
      document.removeEventListener('focusin', warm, true)
    }
  }, [route])
  function finishSplit() {
    const next = routeFromHash()
    if (split === 'close' && next !== route) {
      setRoute(next)
      window.scrollTo(0, 0)
      setSplit('open')
    } else {
      setSplit(null)
    }
  }
  useEffect(() => {
    document.title = pageTitle(route, hash)
  }, [route, hash])
  return (
    <>
      {route !== 'landing' ? (
        <Suspense fallback={<WorkspaceShellSkeleton route={route === 'review' || route === 'developers' ? 'verify' : route} />}>
          <Workspace route={route} token={token} />
        </Suspense>
      ) : (
        <Landing />
      )}
      {split && <RecordSplit phase={split} onFinish={finishSplit} />}
    </>
  )
}

try {
  document.documentElement.classList.toggle('still', localStorage.getItem('sp-still') === 'true')
} catch {
  /* Private browsing */
}
if (routeFromHash() !== 'landing') applyStoredTheme()
const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(<Site />)
