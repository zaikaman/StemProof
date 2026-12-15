import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { StudioHost } from '@stemproof/studio-host'
import { App } from './App'
import './style.css'
import { Landing } from './landing/Landing'
import { RecordSplit } from './landing/RecordSplit'

type SiteRoute = 'landing' | 'verify' | 'studio'

const studioHashes = new Set(['#studio', '#workspace', '#contributor', '#examples'])

function routeFromHash(): SiteRoute {
  const h = location.hash
  if (h === '#verify') return 'verify'
  if (import.meta.env.STEMPROOF_SITE && StudioHost && studioHashes.has(h)) return 'studio'
  return 'landing'
}

function Site() {
  const [route, setRoute] = useState<SiteRoute>(routeFromHash)
  const [split, setSplit] = useState<'close' | 'open' | null>(null)
  useEffect(() => {
    function onHashChange() {
      const next = routeFromHash()
      const enteringOrLeavingHome = (route === 'landing') !== (next === 'landing')
      if (enteringOrLeavingHome && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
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
    document.title =
      route === 'verify'
        ? 'StemProof verifier'
        : route === 'studio'
          ? 'StemProof studio'
          : 'StemProof — Music licensing'
  }, [route])
  return (
    <>
      {route === 'verify' ? <App /> : route === 'studio' && StudioHost ? <StudioHost /> : <Landing />}
      {split && <RecordSplit phase={split} onFinish={finishSplit} />}
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing application root')
createRoot(root).render(<Site />)
