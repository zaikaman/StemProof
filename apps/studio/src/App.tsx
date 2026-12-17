import { hex } from './catalog/api'
import { lazy, Suspense, useState, useEffect } from 'react'
import { AppShell, navigation, PageSkeleton, StudioHeading } from '@stemproof/ui'
import { WalletBar, WalletProvider, WalletStatusStrip, useWallet } from './wallet/WalletContext'
import './catalog/catalog.css'

const StudioWorkspace = lazy(() => import('./StudioWorkspace').then((m) => ({ default: m.StudioWorkspace })))
const PublishStem = lazy(() => import('./PublishStem').then((m) => ({ default: m.PublishStem })))
const RecutPanel = lazy(() => import('./recut/RecutPanel').then((m) => ({ default: m.RecutPanel })))

function StudioAppShell() {
  const { wallet, error } = useWallet()
  const [route, setRoute] = useState(location.hash)
  const publish = route === '#publish'

  useEffect(() => {
    const change = () => setRoute(location.hash)
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])

  return (
    <AppShell
      className="studio-app"
      homeHref="#home"
      groups={navigation(publish ? 'publish' : 'studio')}
      headerLeft={<span className="fc-topbar-title">Stellar Testnet</span>}
      headerRight={<WalletBar />}
    >
      <main className="fc-frame sg">
        {route === '#editor' ? (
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
            {publish && (
              <StudioHeading title="Publish a stem">
                <p>Upload a recording and set the terms for each purchase.</p>
              </StudioHeading>
            )}
            <WalletStatusStrip />
            {error && <p role="alert">{error}</p>}
            <Suspense fallback={<PageSkeleton variant={publish ? 'panel' : 'mix'} label="Loading studio…" />}>
              {publish ? <PublishStem wallet={wallet} /> : <StudioWorkspace wallet={wallet} />}
            </Suspense>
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
