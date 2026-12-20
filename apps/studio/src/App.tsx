import { AccountProvider } from './workspace/AccountPanel'
import { hex, type Stem } from './catalog/api'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { AppShell, PageSkeleton, StudioHeading, navigation } from '@stemproof/ui'
import { WalletBar, WalletProvider, WalletStatusStrip, useWallet } from './wallet/WalletContext'
import './catalog/catalog.css'
import './workspace/workspace.css'

const Projects = lazy(() => import('./workspace/Projects'))
const Arrangement = lazy(() => import('./LicensedMix'))
const StudioWorkspace = lazy(() => import('./StudioWorkspace').then((m) => ({ default: m.StudioWorkspace })))
const PublishStem = lazy(() => import('./PublishStem').then((m) => ({ default: m.PublishStem })))
const RecutPanel = lazy(() => import('./recut/RecutPanel').then((m) => ({ default: m.RecutPanel })))
const Marketplace = lazy(() => import('./marketplace/Marketplace').then((m) => ({ default: m.Marketplace })))

type AppView = 'projects' | 'library' | 'marketplace' | 'studio' | 'publish' | 'dashboard' | 'editor'

function viewFromHash(hash: string): AppView {
  const clean = (hash.split('?')[0] ?? hash).toLowerCase()
  if (clean === '#projects') return 'projects'
  if (clean === '#library') return 'library'
  if (clean === '#marketplace') return 'marketplace'
  if (clean === '#publish') return 'publish'
  if (clean === '#dashboard') return 'dashboard'
  if (clean === '#editor') return 'editor'
  return 'studio'
}

const MusicianDashboard = lazy(() => import('./dashboard/MusicianDashboard').then(m => ({ default: m.MusicianDashboard })))

function StudioAppShell({ status, compact }: { status: React.ReactNode; compact: boolean }) {
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 901px)').matches)
  useEffect(() => {
    const query = window.matchMedia('(min-width: 901px)')
    const resize = () => setWide(query.matches)
    query.addEventListener('change', resize)
    return () => query.removeEventListener('change', resize)
  }, [])
  const inHeader = wide && compact
  const { wallet, error } = useWallet()
  const [route, setRoute] = useState(location.hash)
  const view = viewFromHash(route)
  const params = new URLSearchParams(route.split('?')[1])
  const replaces = params.get('replaces')
  const account = params.get('wallet') || wallet?.account
  const arranging = view === 'studio' && params.get('mode') === 'arrange'
  const [arrangementMounted, mountArrangement] = useState(arranging)
  useEffect(() => { if (arranging) mountArrangement(true) }, [arranging])
  const studioView = !arranging && (view === 'studio' || view === 'library')
  const [studioMounted, setStudioMounted] = useState(studioView)
  const [inStudio, setInStudio] = useState<string[]>([])
  const [multi, setMulti] = useState(false)
  const [pendingStem, setPendingStem] = useState<Stem | null>(null)

  useEffect(() => {
    if (studioView) setStudioMounted(true)
  }, [studioView])

  useEffect(() => {
    const change = () => setRoute(location.hash)
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  const handleAddToStudio = useCallback((stem: Stem) => {
    setPendingStem(stem)
    setStudioMounted(true)
    const url = new URL(location.href)
    url.searchParams.set('stem', stem.id)
    url.hash = 'studio'
    history.replaceState(null, '', url)
    setRoute('#studio')
    window.dispatchEvent(new Event('hashchange'))
    window.scrollTo(0, 0)
  }, [])

  const clearPendingStem = useCallback(() => {
    setPendingStem(null)
  }, [])

  const activeNav = view === 'editor' ? 'studio' : view

  return (
    <AppShell
      className="studio-app"
      homeHref="#home"
      groups={navigation(activeNav)}
      headerLeft={<><span className="fc-topbar-title">Stellar Testnet</span>{inHeader && status}</>}
      headerRight={<WalletBar />}
    >
      <main className="fc-frame sg">
        {!inHeader && status}
        {(arrangementMounted || arranging) && <div hidden={!arranging}>
          <Suspense fallback={<PageSkeleton variant="workspace" label="Opening mix…" />}>
            <Arrangement active={arranging} publish={params.has('publish')}/>
          </Suspense>
        </div>}
        {view === 'editor' ? (
          <Suspense fallback={<PageSkeleton variant="workspace" label="Opening editor…" />}>
            <RecutPanel
              active
              signWithWallet={async (editor, digest) => {
                const { StrKey } = await import('@stemproof/stellar')
                if (!wallet || hex(StrKey.decodeEd25519PublicKey(wallet.account)) !== editor) throw Error()
                return wallet.signApproval('sign edition', digest)
              }}
            />
          </Suspense>
        ) : (
          <>
            {view === 'dashboard' && (
              <StudioHeading title="Musician dashboard" actions={
                multi ? <a className="fc-btn fc-btn-primary fc-btn-sm" href="#studio?mode=arrange&publish">Publish recording</a>
                  : <a className="fc-btn fc-btn-primary fc-btn-sm" href="#publish">Publish a stem</a>
              }>
                <p>Track earnings and manage your recordings.</p>
              </StudioHeading>
            )}
            {view === 'dashboard' && account === wallet?.account && <WalletStatusStrip />}
            {error && <p role="alert">{error}</p>}

            {view === 'projects' && <Suspense fallback={<PageSkeleton variant="projects" label="Opening projects…" />}>
              <Projects />
            </Suspense>}
            {view === 'marketplace' && (
              <Suspense fallback={<PageSkeleton variant="projects" label="Loading marketplace…" />}>
                <Marketplace inStudio={inStudio} wallet={wallet} onAddToStudio={handleAddToStudio} />
              </Suspense>
            )}

            {view === 'publish' && (
              <Suspense fallback={<PageSkeleton variant="panel" label="Loading publish form…" />}>
                <PublishStem key={replaces ? replaces + wallet?.account : route} wallet={wallet} replaces={replaces} />
              </Suspense>
            )}

            {view === 'dashboard' && (
              <Suspense fallback={<PageSkeleton variant="panel" label="Loading dashboard…" />}>
                <MusicianDashboard key={account} account={account} multi={multi} setMulti={setMulti} />
              </Suspense>
            )}

            {studioMounted && (
              <div hidden={!studioView}>
                <Suspense fallback={<PageSkeleton variant="mix" label="Loading studio…" />}>
                  <StudioWorkspace
                    onSelection={setInStudio}
                    wallet={wallet}
                    view={view}
                    backups={params.has('recovery')}
                    inactive={!studioView}
                    pendingStem={pendingStem}
                    onPendingStemApplied={clearPendingStem}
                  />
                </Suspense>
              </div>
            )}
          </>
        )}
      </main>
    </AppShell>
  )
}

export function App() {
  return (
    <WalletProvider>
      <AccountProvider>{(scope, status, compact) => <StudioAppShell key={scope} status={status} compact={!!compact} />}</AccountProvider>
    </WalletProvider>
  )
}
