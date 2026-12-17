import { hex } from './catalog/api'
import { lazy, Suspense, useState, useEffect, useRef } from 'react'
import { AppShell, Dialog, navigation, PageSkeleton, StudioHeading } from '@stemproof/ui'
import type { WalletOption, PayoutWallet } from '@stemproof/stellar'
import { formatXlm } from './orders/money'
import { issue } from './catalog/api'
import './catalog/catalog.css'

const StudioWorkspace = lazy(() => import('./StudioWorkspace').then((m) => ({ default: m.StudioWorkspace })))
const PublishStem = lazy(() => import('./PublishStem').then((m) => ({ default: m.PublishStem })))
const RecutPanel = lazy(() => import('./recut/RecutPanel').then((m) => ({ default: m.RecutPanel })))

let walletOptionsCache: Promise<WalletOption[]> | undefined
function loadWalletOptions(): Promise<WalletOption[]> {
  if (!walletOptionsCache) {
    walletOptionsCache = import('@stemproof/stellar')
      .then((m) => m.detectWallets())
      .catch((e) => {
        walletOptionsCache = undefined
        throw e
      })
  }
  return walletOptionsCache
}

export function App() {
  const connected = useRef<PayoutWallet | undefined>(undefined)
  useEffect(
    () => () => {
      void connected.current?.disconnect()
    },
    [],
  )
  const [route, setRoute] = useState(location.hash)
  const [wallet, setWallet] = useState<PayoutWallet>()
  const [options, setOptions] = useState<WalletOption[]>([])
  const [show, picker] = useState(false)
  const [balance, update] = useState<string>()
  const [error, fail] = useState('')
  const [busy, wait] = useState(false)
  const publish = route === '#publish'
  useEffect(() => {
    const change = () => setRoute(location.hash)
    window.addEventListener('hashchange', change)
    return () => window.removeEventListener('hashchange', change)
  }, [])
  useEffect(() => {
    if (!show || location.protocol === 'file:' || options.length) return
    let active = true
    void loadWalletOptions()
      .then((list) => {
        if (active) setOptions(list)
      })
      .catch((e) => {
        if (active) fail(issue(e))
      })
    return () => {
      active = false
    }
  }, [show, options.length])
  useEffect(() => {
    update(undefined)
    if (!wallet) return
    let closed = false
    const refresh = () =>
      wallet
        .balance()
        .then((v) => {
          if (!closed) update(v ?? '0')
        })
        .catch((e) => {
          if (!closed) fail(issue(e))
        })
    void refresh()
    const timer = setInterval(refresh, 20000)
    return () => {
      closed = true
      clearInterval(timer)
    }
  }, [wallet])
  async function connect(id?: string) {
    wait(true)
    fail('')
    try {
      if (wallet) {
        await wallet.disconnect()
        connected.current = undefined
        setWallet(undefined)
        return
      }
      const chosen = options.find((o) => o.id === id)
      if (!chosen?.supportsMessageSign) throw Error('Choose a wallet with message signing.')
      const { connectWallet } = await import('@stemproof/stellar')
      connected.current = await connectWallet(() => setWallet(undefined), chosen.id)
      setWallet(connected.current)
      picker(false)
    } catch (e) {
      picker(false)
      fail(issue(e))
    } finally {
      wait(false)
    }
  }
  return (
    <AppShell
      className="studio-app"
      homeHref="#home"
      groups={navigation(publish ? 'publish' : 'studio')}
      headerLeft={<span className="fc-topbar-title">Stellar Testnet</span>}
      headerRight={
        location.protocol === 'file:' ? (
          <span className="mode-pill">Local preview</span>
        ) : (
          <div className="sg-wallet">
            {wallet ? (
              <>
                <span>{balance !== undefined ? formatXlm(balance) + ' XLM' : 'Checking balance'}</span>
                <button className="fc-btn fc-btn-secondary" disabled={busy} onClick={() => connect()}>
                  Disconnect
                </button>
              </>
            ) : (
              <Dialog.Root open={show} onOpenChange={picker}>
                <Dialog.Trigger className="fc-btn fc-btn-secondary">Connect wallet</Dialog.Trigger>
                <Dialog.Portal>
                  <Dialog.Overlay className="scrim" />
                  <Dialog.Content className="inspector sg-picker">
                    <div className="sp-modal-head">
                      <div>
                        <Dialog.Title>Connect wallet</Dialog.Title>
                        <Dialog.Description>
                          Choose a Stellar Testnet wallet that can sign messages and transactions.
                        </Dialog.Description>
                      </div>
                      <Dialog.Close className="fc-btn fc-btn-secondary fc-btn-sm">Close</Dialog.Close>
                    </div>
                    {!options.length && <p role="status">Checking wallets…</p>}
                    {options.map((o) => (
                      <button
                        type="button"
                        className="sg-option"
                        disabled={busy || !o.supportsMessageSign}
                        key={o.id}
                        onClick={() => connect(o.id)}
                      >
                        <strong>{o.name}</strong>
                        <span>
                          {!o.supportsMessageSign
                            ? 'Transactions only'
                            : o.available
                              ? 'Detected'
                              : 'Connect'}
                        </span>
                      </button>
                    ))}
                  </Dialog.Content>
                </Dialog.Portal>
              </Dialog.Root>
            )}
          </div>
        )
      }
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
            <StudioHeading title={publish ? 'Publish a stem' : 'Licensing studio'} artwork="contour">
              <p className="section-lead">
                {publish
                  ? 'Set the price and edits for every purchase of this recording.'
                  : 'Build a mix, check the terms and pay three musicians in one transaction.'}
              </p>
            </StudioHeading>
            {wallet && <p className="sp-mono sg-account">{wallet.account}</p>}
            {wallet && balance === '0' && (
              <button
                className="fc-btn fc-btn-secondary"
                disabled={busy}
                onClick={async () => {
                  wait(true)
                  try {
                    const { fundTestnetAccount } = await import('@stemproof/stellar')
                    if (!(await fundTestnetAccount(wallet.account)))
                      throw Error('Friendbot unavailable. Try again later.')
                    update((await wallet.balance()) ?? '0')
                  } catch (e) {
                    picker(false)
                    fail(issue(e))
                  } finally {
                    wait(false)
                  }
                }}
              >
                Fund Testnet account via Friendbot
              </button>
            )}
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
