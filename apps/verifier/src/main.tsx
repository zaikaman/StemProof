import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import './style.css'
import { StudioHost } from '@stemproof/studio-host'
import { teamSection } from '@stemproof/ui'
import { App } from './App'
import { Landing } from './landing/Landing'
import { RecordSplit } from './landing/RecordSplit'

type SiteRoute = 'landing' | 'verify' | 'studio' | 'listen' | 'brief'

const studioHashes = new Set([
  '#studio',
  '#workspace',
  '#contributor',
  '#reviewer',
  '#invited',
  '#examples',
  '#app',
  '#projects',
  '#templates',
  '#templates/musician',
  '#templates/client',
  '#editor',
  '#settings',
  '#settings/keys',
  '#new',
])

function routeFromHash(): SiteRoute {
  const h = location.hash
  if (import.meta.env.STEMPROOF_SITE && (h === '#listen' || h === '#brief')) return h.slice(1) as SiteRoute
  if (h === '#verify') return 'verify'
  if (import.meta.env.STEMPROOF_SITE && StudioHost && (studioHashes.has(h) || teamSection(h) || h.startsWith('#join/')))
    return 'studio'
  return 'landing'
}

function Site() {
  const [route, setRoute] = useState<SiteRoute>(routeFromHash)
  const [split, setSplit] = useState<'close' | 'open' | null>(null)
  useEffect(() => {
    function onHashChange() {
      const next = routeFromHash()
      const enteringOrLeavingHome = (route === 'landing') !== (next === 'landing')
      if (
        enteringOrLeavingHome &&
        !document.documentElement.classList.contains('still') &&
        !matchMedia('(prefers-reduced-motion: reduce)').matches &&
        !matchMedia('(max-width: 759px), (pointer: coarse)').matches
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
    document.title = ['verify', 'listen', 'brief'].includes(route)
      ? 'StemProof verifier'
      : route === 'studio'
        ? 'StemProof studio'
        : 'StemProof — Music licensing'
  }, [route])
  return (
    <>
      {route === 'verify' || route === 'listen' || route === 'brief' ? (
        <App key={route} example={route === 'listen'} brief={route === 'brief'} />
      ) : route === 'studio' && StudioHost ? (
        <StudioHost />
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
const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(<Site />)
