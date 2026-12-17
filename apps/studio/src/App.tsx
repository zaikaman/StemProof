import { hex, searchStems, type Stem } from './catalog/api'
import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { AppShell, ListRowsSkeleton, PageSkeleton, StatusBadge, StudioHeading, navigation } from '@stemproof/ui'
import { formatXlm } from './orders/money'
import { WalletBar, WalletProvider, WalletStatusStrip, useWallet } from './wallet/WalletContext'
import './catalog/catalog.css'

const StudioWorkspace = lazy(() => import('./StudioWorkspace').then((m) => ({ default: m.StudioWorkspace })))
const PublishStem = lazy(() => import('./PublishStem').then((m) => ({ default: m.PublishStem })))
const RecutPanel = lazy(() => import('./recut/RecutPanel').then((m) => ({ default: m.RecutPanel })))
const Marketplace = lazy(() => import('./marketplace/Marketplace').then((m) => ({ default: m.Marketplace })))

type AppView = 'marketplace' | 'studio' | 'publish' | 'dashboard' | 'editor'

function viewFromHash(hash: string): AppView {
  const clean = (hash.split('?')[0] ?? hash).toLowerCase()
  if (clean === '#marketplace') return 'marketplace'
  if (clean === '#publish') return 'publish'
  if (clean === '#dashboard') return 'dashboard'
  if (clean === '#editor') return 'editor'
  return 'studio'
}

function DashboardPreview({
  walletAccount,
  onConnectSession,
  walletBusy,
}: {
  walletAccount?: string | undefined
  onConnectSession: () => Promise<unknown>
  walletBusy: boolean
}) {
  const [listings, setListings] = useState<Stem[]>([])
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!walletAccount) {
      setListings([])
      return
    }
    let closed = false
    setLoading(true)
    void searchStems({ payee: walletAccount, includeInactive: true })
      .then((rows) => {
        if (!closed) {
          setListings(rows)
          setLoading(false)
        }
      })
      .catch(() => {
        if (!closed) setLoading(false)
      })
    return () => {
      closed = true
    }
  }, [walletAccount])

  return (
    <section className="fc-band sg-form">
      <StudioHeading
        title="Musician dashboard"
        actions={
          <a className="fc-btn fc-btn-primary fc-btn-sm" href="#publish">
            Publish a stem
          </a>
        }
      >
        <p>Manage listings and review published catalog entries for your payout wallet.</p>
      </StudioHeading>
      {!walletAccount ? (
        <div className="sg-row">
          <p className="sp-field-hint">Connect a Stellar wallet or activate the Testnet wallet to view your listings.</p>
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm"
            disabled={walletBusy}
            onClick={() => void onConnectSession()}
          >
            {walletBusy ? 'Activating…' : 'Use Testnet wallet'}
          </button>
        </div>
      ) : loading ? (
        <ListRowsSkeleton rows={2} label="Loading musician listings…" />
      ) : listings.length === 0 ? (
        <p className="sp-field-hint">No stems published for this payout wallet yet.</p>
      ) : (
        <ul className="mp-profile-list">
          {listings.map((stem) => (
            <li key={stem.id} className="mp-profile-row">
              <div className="mp-profile-row-info">
                <strong>{stem.title}</strong>
                <span className="sp-field-hint">
                  {stem.genre ?? 'Electronic'} · {formatXlm(stem.grant.minPrice)} XLM
                </span>
              </div>
              <StatusBadge tone={stem.active === false ? 'neutral' : 'pass'}>
                {stem.active === false ? 'Unlisted' : 'Active'}
              </StatusBadge>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function StudioAppShell() {
  const { wallet, error, busy: walletBusy, connectSession } = useWallet()
  const [route, setRoute] = useState(location.hash)
  const view = viewFromHash(route)
  const [studioMounted, setStudioMounted] = useState(() => view === 'studio')
  const [pendingStem, setPendingStem] = useState<Stem | null>(null)

  useEffect(() => {
    if (view === 'studio') setStudioMounted(true)
  }, [view])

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
      headerLeft={<span className="fc-topbar-title">Stellar Testnet</span>}
      headerRight={<WalletBar />}
    >
      <main className="fc-frame sg">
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
            {view === 'publish' && (
              <StudioHeading title="Publish a stem">
                <p>Upload a recording and set the terms for each purchase.</p>
              </StudioHeading>
            )}
            <WalletStatusStrip />
            {error && <p role="alert">{error}</p>}

            {view === 'marketplace' && (
              <Suspense fallback={<PageSkeleton variant="projects" label="Loading marketplace…" />}>
                <Marketplace wallet={wallet} onAddToStudio={handleAddToStudio} />
              </Suspense>
            )}

            {view === 'publish' && (
              <Suspense fallback={<PageSkeleton variant="panel" label="Loading publish form…" />}>
                <PublishStem wallet={wallet} />
              </Suspense>
            )}

            {view === 'dashboard' && (
              <DashboardPreview
                walletAccount={wallet?.account}
                onConnectSession={connectSession}
                walletBusy={walletBusy}
              />
            )}

            {studioMounted && (
              <div hidden={view !== 'studio'}>
                <Suspense fallback={<PageSkeleton variant="mix" label="Loading studio…" />}>
                  <StudioWorkspace
                    wallet={wallet}
                    inactive={view !== 'studio'}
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
      <StudioAppShell />
    </WalletProvider>
  )
}
