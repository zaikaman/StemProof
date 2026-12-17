import { RecutPanel } from './recut/RecutPanel'
import { StrKey } from '@stemproof/stellar'
import { hex } from './catalog/api'
import { useState, useEffect, useRef } from 'react'
import { AppShell, Dialog, navigation, StudioHeading } from '@stemproof/ui'
import {
  connectWallet,
  detectWallets,
  fundTestnetAccount,
  type WalletOption,
  type PayoutWallet,
} from '@stemproof/stellar'
import { formatXlm } from './orders/money'
import { StudioWorkspace } from './StudioWorkspace'
import { PublishStem } from './PublishStem'
import { issue } from './catalog/api'
import './catalog/catalog.css'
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
    if (location.protocol !== 'file:')
      void detectWallets()
        .then(setOptions)
        .catch((e) => fail(issue(e)))
    return () => window.removeEventListener('hashchange', change)
  }, [])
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
          <RecutPanel
            active
            signWithWallet={async (editor, digest) => {
              if (!wallet || hex(StrKey.decodeEd25519PublicKey(wallet.account)) !== editor) throw Error()
              return wallet.signApproval('sign edition', digest)
            }}
          />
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
            {publish ? <PublishStem wallet={wallet} /> : <StudioWorkspace wallet={wallet} />}
          </>
        )}
      </main>
    </AppShell>
  )
}
