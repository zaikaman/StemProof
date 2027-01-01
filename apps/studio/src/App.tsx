import { SupervisorProvider } from './supervisor/state'
import { AccountProvider } from './workspace/AccountPanel'
import { hex } from './catalog/api'
import { lazy, Suspense, useEffect, useState } from 'react'
import { AppShell, PageSkeleton, StudioHeading, navigation } from '@stemproof/ui'
import { WalletBar, WalletProvider, WalletStatusStrip, useWallet } from './wallet/WalletContext'
import './catalog/catalog.css'
import './workspace/workspace.css'

const Projects = lazy(() => import('./workspace/Projects'))
const Arrangement = lazy(() => import('./LicensedMix'))
const Library = lazy(() => import('./workspace/PurchasedLibrary'))
const RecutPanel = lazy(() => import('./recut/RecutPanel').then((m) => ({ default: m.RecutPanel })))
const Marketplace = lazy(() => import('./marketplace/Marketplace').then((m) => ({ default: m.Marketplace })))

const Campaigns = lazy(() => import('./workspace/Campaigns'))

type AppView = 'supervisor' | 'campaigns' | 'projects' | 'library' | 'marketplace' | 'studio' | 'publish' | 'dashboard' | 'orders' | 'editor'

function viewFromHash(hash: string): AppView {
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

const MusicianDashboard = lazy(() => import('./dashboard/MusicianDashboard').then(m => ({ default: m.MusicianDashboard })))

function StudioAppShell({ scope, status, compact }: { scope: string; status: React.ReactNode; compact: boolean }) {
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
  const account = params.get('wallet') || wallet?.account
  const browsing = view === 'marketplace' && params.has('browse')
  const inStudio = view === 'supervisor' || view === 'studio' || view === 'publish' || view === 'orders'
  const [mounted, mount] = useState(inStudio || browsing)
  const [project, setProject] = useState<{id: string; name: string}>()
  const [recordings, setRecordings] = useState<string[]>([])
  useEffect(() => { if (inStudio || browsing) mount(true) }, [inStudio, browsing])

  useEffect(() => {
    const change = () => setRoute(location.hash)
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  const activeNav = view === 'editor' || view === 'orders' ? 'studio' : view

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
        {(mounted || inStudio || browsing) && <div hidden={!inStudio}>
          <Suspense fallback={<PageSkeleton variant="workspace" label="Opening mix…" />}>
            <Arrangement onProject={setProject} onSelection={setRecordings}
              supervising={view === 'supervisor'} active={inStudio || browsing} browsing={browsing} publish={view === 'publish'} showOrders={view === 'orders'} />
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
                <a className="fc-btn fc-btn-primary fc-btn-sm" href="#publish">Publish recording</a>
              }>
                <p>Track earnings and manage your recordings.</p>
              </StudioHeading>
            )}
            {view === 'dashboard' && account === wallet?.account && <WalletStatusStrip />}
            {error && <p role="alert">{error}</p>}

            {view === 'campaigns' && <Suspense fallback={<PageSkeleton variant="projects" label="Opening campaigns…" />}>
              <Campaigns scope={scope} key={wallet?.account} selected={params.get('id')} procurement={params.get('procurement')} />
            </Suspense>}
            {view === 'projects' && <Suspense fallback={<PageSkeleton variant="projects" label="Opening projects…" />}>
              <Projects onArchive={id => {
                if (project?.id === id) {
                  mount(false)
                  setProject(undefined)
                  setRecordings([])
                }
              }} />
            </Suspense>}
            {view === 'marketplace' && (
              <Suspense fallback={<PageSkeleton variant="projects" label="Loading marketplace…" />}>
                <Marketplace projectName={project?.name ?? ''} inStudio={recordings} wallet={wallet} browsing={browsing} />
              </Suspense>
            )}

            {view === 'library' && <Suspense fallback={<PageSkeleton variant="panel" label="Loading library…" />}>
              <Library account={wallet?.account} backups={params.has('recovery')} />
            </Suspense>}

            {view === 'dashboard' && (
              <Suspense fallback={<PageSkeleton variant="panel" label="Loading dashboard…" />}>
                <MusicianDashboard key={account} account={account} />
              </Suspense>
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
      <AccountProvider>{(scope, status, compact, send, agentPay) => <SupervisorProvider key={scope} scope={scope} send={send} agentPay={agentPay}><StudioAppShell scope={scope} key={scope} status={status} compact={!!compact} /></SupervisorProvider>}</AccountProvider>
    </WalletProvider>
  )
}
