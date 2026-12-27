import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { ActionDialog, Dialog, IconWallet } from '@stemproof/ui'
import type { PayoutWallet, WalletId, WalletOption } from '@stemproof/stellar'
import { flushWorkspace } from '../workspace/flush'
import { issue } from '../catalog/api'
import { formatXlm } from '../orders/money'

const SESSION_STORAGE_KEY = 'stemproof.activeWallet'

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

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

export interface ActiveSmartAccount {
  contractId: string
  campaignId: string
  campaignLabel: string
  assetSymbol: 'XLM' | 'USDC'
  spent: string
  budgetCap: string
  maxPerOrder: string
  expiresAt: string
}

export interface WalletContextValue {
  wallet: PayoutWallet | undefined
  options: WalletOption[]
  balance: string | undefined
  busy: boolean
  funding: boolean
  error: string
  pickerOpen: boolean
  setPickerOpen: (open: boolean) => void
  activeSmartAccount: ActiveSmartAccount | undefined
  setActiveSmartAccount: (account: ActiveSmartAccount) => void
  clearActiveSmartAccount: () => void
  connect: (walletId: WalletId) => Promise<void>
  connectSession: () => Promise<void>
  disconnect: () => Promise<void>
  fundAccount: () => Promise<void>
  resetSession: () => Promise<void>
  refreshBalance: () => Promise<void>
  clearError: () => void
}

const WalletContext = createContext<WalletContextValue | null>(null)

export function useOptionalWallet(){return useContext(WalletContext)?.wallet}
export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext)
  if (!ctx) {
    throw new Error('useWallet must be used inside WalletProvider.')
  }
  return ctx
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const connectedRef = useRef<PayoutWallet | undefined>(undefined)
  const [wallet, setWallet] = useState<PayoutWallet>()
  const [options, setOptions] = useState<WalletOption[]>([])
  const [pickerOpen, setPickerOpen] = useState(false)
  const [activeSmartAccount, setActiveSmartAccount] = useState<ActiveSmartAccount>()
  useEffect(() => {
    setActiveSmartAccount(undefined)
    if (!wallet || location.protocol === 'file:') return
    let closed = false
    let stop: (() => void) | undefined
    void import('../workspace/budgetSync').then(({ watchBudgets }) => {
      if (closed) return
      stop = watchBudgets(wallet.account, accounts => {
        setActiveSmartAccount(active => {
          const row = accounts.find(a => a.contractId === active?.contractId)
          if (!active || !row) return active
          return { ...active, spent: row.spent, budgetCap: row.budgetCap, maxPerOrder: row.maxPerOrder }
        })
      })
    }).catch(() => {})
    return () => { closed = true; stop?.() }
  }, [wallet?.account])
  const [balance, setBalance] = useState<string>()
  const [balanceError, setBalanceError] = useState('')
  const balanceRequest = useRef(0)
  const [busy, setBusy] = useState(false)
  const [funding, setFunding] = useState(false)
  const [error, setError] = useState('')

  useEffect(
    () => () => {
      void connectedRef.current?.disconnect()
    },
    [],
  )

  useEffect(() => {
    if (!pickerOpen || location.protocol === 'file:' || options.length) return
    let active = true
    void loadWalletOptions()
      .then((list) => {
        if (active) setOptions(list)
      })
      .catch((e) => {
        if (active) setError(issue(e))
      })
    return () => {
      active = false
    }
  }, [pickerOpen, options.length])

  const refreshBalance = useCallback(async () => {
    const activeWallet = connectedRef.current
    if (!activeWallet || isBrowserOffline()) return
    const request = ++balanceRequest.current
    try {
      const value = await activeWallet.balance()
      if (connectedRef.current === activeWallet && request === balanceRequest.current) {
        setBalanceError('')
        setBalance(value ?? '0')
      }
    } catch (e) {
      if (connectedRef.current === activeWallet && request === balanceRequest.current) {
        setBalanceError(issue(e))
      }
    }
  }, [])

  useEffect(() => {
    setBalance(undefined)
    setBalanceError('')
    if (!wallet) return
    const check = () => void refreshBalance()
    check()
    const timer = setInterval(check, 20000)
    const onOnline = () => check()
    window.addEventListener('online', onOnline)
    window.addEventListener('focus', onOnline)
    window.addEventListener('stemproof-budget-changed', onOnline)
    return () => {
      balanceRequest.current++
      clearInterval(timer)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('focus', onOnline)
      window.removeEventListener('stemproof-budget-changed', onOnline)
    }
  }, [wallet, refreshBalance])

  const connect = useCallback(async (walletId: WalletId) => {
    setBusy(true)
    setError('')
    try {
      if (connectedRef.current) {
        await flushWorkspace()
        await connectedRef.current?.disconnect()
        connectedRef.current = undefined
        setWallet(undefined)
      }
      if (walletId !== 'session') {
        const availableOptions = options.length ? options : await loadWalletOptions()
        if (!options.length) setOptions(availableOptions)
        const chosen = availableOptions.find((o) => o.id === walletId)
        if (!chosen?.supportsMessageSign) {
          throw Error('Choose a wallet with message signing.')
        }
      }
      const { connectWallet } = await import('@stemproof/stellar')
      const next = await connectWallet(() => {
        connectedRef.current = undefined
        setWallet(undefined)
        try {
          sessionStorage.removeItem(SESSION_STORAGE_KEY)
        } catch {
          /* Ignore storage errors. */
        }
      }, walletId)
      await flushWorkspace()
      connectedRef.current = next
      setWallet(next)
      setPickerOpen(false)
      try {
        if (walletId === 'session') sessionStorage.setItem(SESSION_STORAGE_KEY, 'session')
        else sessionStorage.removeItem(SESSION_STORAGE_KEY)
      } catch {
        /* Ignore storage errors. */
      }
    } catch (e) {
      setPickerOpen(false)
      setError(issue(e))
    } finally {
      setBusy(false)
    }
  }, [options])

  const connectSession = useCallback(() => connect('session'), [connect])

  const disconnect = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      if (connectedRef.current) {
        await flushWorkspace()
        await connectedRef.current?.disconnect()
        connectedRef.current = undefined
      }
      setWallet(undefined)
      setBalance(undefined)
      try {
        sessionStorage.removeItem(SESSION_STORAGE_KEY)
      } catch {
        /* Ignore storage errors. */
      }
    } catch (e) {
      setError(issue(e))
    } finally {
      setBusy(false)
    }
  }, [])

  const fundAccount = useCallback(async () => {
    const activeWallet = connectedRef.current
    if (!activeWallet) return
    setFunding(true)
    setError('')
    try {
      const { fundTestnetAccount } = await import('@stemproof/stellar')
      if (!(await fundTestnetAccount(activeWallet.account))) {
        throw Error('Friendbot unavailable. Try again later.')
      }
      setBalance((await activeWallet.balance()) ?? '0')
    } catch (e) {
      setPickerOpen(false)
      setError(issue(e))
    } finally {
      setFunding(false)
    }
  }, [])

  const resetSession = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      if (connectedRef.current) {
        await flushWorkspace()
        await connectedRef.current?.disconnect()
        connectedRef.current = undefined
        setWallet(undefined)
      }
      const { resetSessionWallet, connectWallet } = await import('@stemproof/stellar')
      await resetSessionWallet()
      const next = await connectWallet(() => {
        connectedRef.current = undefined
        setWallet(undefined)
      }, 'session')
      await flushWorkspace()
      connectedRef.current = next
      setWallet(next)
      try {
        sessionStorage.setItem(SESSION_STORAGE_KEY, 'session')
      } catch {
        /* Ignore storage errors. */
      }
    } catch (e) {
      setError(issue(e))
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    if (location.protocol === 'file:' || connectedRef.current) return
    let active = true
    try {
      if (sessionStorage.getItem(SESSION_STORAGE_KEY) !== 'session') return
    } catch {
      return
    }
    void import('@stemproof/stellar')
      .then(({ hasSessionWallet, connectWallet }) =>
        hasSessionWallet().then((exists) => {
          if (!exists || !active || connectedRef.current) return null
          return connectWallet(() => {
            connectedRef.current = undefined
            setWallet(undefined)
          }, 'session')
        }),
      )
      .then(async (restored) => {
        if (restored && active && !connectedRef.current) await flushWorkspace()
        if (restored && active && !connectedRef.current) {
          connectedRef.current = restored
          setWallet(restored)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  return (
    <WalletContext.Provider
      value={{
        wallet,
        options,
        balance,
        busy,
        funding,
        error: error || balanceError,
        pickerOpen,
        setPickerOpen,
        activeSmartAccount,
        setActiveSmartAccount,
        clearActiveSmartAccount: () => setActiveSmartAccount(undefined),
        connect,
        connectSession,
        disconnect,
        fundAccount,
        resetSession,
        refreshBalance,
        clearError: () => { setError(''); setBalanceError('') },
      }}
    >
      {children}
    </WalletContext.Provider>
  )
}

export function WalletBar() {
  const { wallet, options, balance, busy, pickerOpen, setPickerOpen, connect, connectSession, disconnect } =
    useWallet()
  const pickerOpener = useRef<HTMLButtonElement | null>(null)

  if (location.protocol === 'file:') {
    return <span className="mode-pill">Local preview</span>
  }

  if (wallet) {
    const offline = isBrowserOffline()
    return (
      <div className="sg-wallet">
        <span className="sg-wallet-pill">
          {wallet.walletId === 'session' ? 'Session' : wallet.walletName}
        </span>
          <span className="sg-wallet-balance sp-mono" role="status" title="Wallet balance, separate from campaign funds" aria-label="Wallet balance">
            <span className="sg-wallet-label">Wallet </span>
          {balance !== undefined ? formatXlm(balance) + ' XLM' : offline ? 'Offline' : 'Checking balance'}
        </span>
        <button
          type="button"
          className="fc-btn fc-btn-secondary fc-btn-sm"
          disabled={busy}
          onClick={() => void disconnect()}
        >
          Disconnect
        </button>
      </div>
    )
  }

  return (
    <div className="sg-wallet">
      <button
        type="button"
        className="fc-btn fc-btn-secondary"
        aria-live="polite"
        disabled={busy}
        onClick={() => void connectSession()}
      >
        {busy ? 'Activating…' : 'Testnet wallet'}
      </button>
      <Dialog.Root open={pickerOpen} onOpenChange={setPickerOpen}>
        <Dialog.Trigger className="fc-btn fc-btn-secondary connect-wallet" aria-label="Connect wallet" title="Connect wallet">
          <IconWallet /><span>Connect wallet</span>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content
            className="inspector sg-picker"
            onOpenAutoFocus={() => {
              // Publish can open the same picker from its payout controls.
              pickerOpener.current = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null
            }}
            onCloseAutoFocus={(event) => {
              const opener = pickerOpener.current
              if (!opener?.isConnected || opener.disabled) return
              event.preventDefault()
              opener.focus()
            }}
          >
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Connect wallet</Dialog.Title>
                <Dialog.Description>
                  The Testnet session key lives only in this browser. Clearing site data loses it. Connect an external wallet for access across devices.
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
                onClick={() => void connect(o.id)}
              >
                <div className="sg-option-meta">
                  <strong>{o.name}</strong>
                  <span className="sp-field-hint">{o.summary}</span>
                </div>
                <span className="sg-option-status">
                  {o.id === 'session'
                    ? 'Instant · Auto-funded'
                    : !o.supportsMessageSign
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
    </div>
  )
}

function FundTestnet() {
  const { balance, busy, funding, fundAccount } = useWallet()
  if (balance !== '0' || isBrowserOffline()) return null
  return (
    <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm"
      aria-live="polite" disabled={busy || funding} onClick={() => void fundAccount()}>
      {funding ? 'Funding…' : 'Fund Testnet'}
    </button>
  )
}

export function StudioWallet() {
  const { wallet } = useWallet()
  if (!wallet) return null
  return (
    <div className="sg-studio-wallet">
      <Dialog.Root>
        <Dialog.Trigger className="fc-btn fc-btn-ghost fc-btn-sm" aria-label="Wallet details">
          <IconWallet />
          <span className="sp-mono">{wallet.account.slice(0, 4)}…{wallet.account.slice(-4)}</span>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector sg-wallet-details">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>{wallet.walletName}</Dialog.Title>
                <Dialog.Description>Stellar Testnet account details</Dialog.Description>
              </div>
              <Dialog.Close className="fc-btn fc-btn-secondary fc-btn-sm">Close</Dialog.Close>
            </div>
            <WalletStatusStrip />
            <RecoveryGuide />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <FundTestnet />
    </div>
  )
}

export function CheckoutRecovery() {
  const { wallet } = useWallet()
  return <p className="sp-field-hint">
    {wallet?.walletId === 'session'
      ? 'Clearing this browser or replacing the session key permanently removes signing access. '
      : 'Keep access to the wallet that pays. '}
    Encrypted order backups cannot restore wallet keys. <a href="#library?recovery">Backups and recovery</a>
  </p>
}

export function RecoveryGuide() {
  return <details className="recovery-guide">
    <summary>What can I recover?</summary>
    <div>
      <p>Disconnecting keeps your Testnet session key in this browser. Reconnect here with Testnet wallet. Clearing site data or replacing that key permanently removes signing access. A new session uses a different account.</p>
      <p>After storage loss, reconnect the same external wallet and import your encrypted Library backup with its passphrase. Save a separate .sporder backup for each purchase. A transaction hash alone cannot restore private terms, recordings or wallet keys.</p>
      <p>Save your WAV, matching evidence and brief separately for offline checks. A Studio project file restores audio and edits only. Local drafts, versions and campaign fields are lost if you clear storage.</p>
    </div>
  </details>
}

export function WalletStatusStrip() {
  const { wallet, busy, funding, resetSession, activeSmartAccount, clearActiveSmartAccount } = useWallet()
  const [replacing, confirmReplacement] = useState(false)
  if (!wallet) return null

  return (
    <div className="sg-account-bar">
      <div className="sg-account-meta">
        <span className="sg-wallet-pill">
          {wallet.walletName}
        </span>
        <code className="sp-mono sg-account">{wallet.account}</code>
        {activeSmartAccount && (
          <span className="sg-wallet-pill sp-mono" title={activeSmartAccount.contractId}>
            {activeSmartAccount.campaignLabel} · Spent {formatXlm(activeSmartAccount.spent)}/{formatXlm(activeSmartAccount.budgetCap)} {activeSmartAccount.assetSymbol}
          </span>
        )}
      </div>
      <div className="sg-row">
        {activeSmartAccount && (
          <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={clearActiveSmartAccount}>
            Unpin budget
          </button>
        )}
        <FundTestnet />
        {wallet.walletId === 'session' && (
          <ActionDialog open={replacing} onOpenChange={confirmReplacement}
            label="Session settings" title="Replace this wallet?"
            description="Creating a new session key permanently removes this browser’s key. You’ll lose signing access to this wallet, its listings and orders.">
            <button type="button" className="fc-btn fc-btn-secondary" disabled={busy || funding}
              onClick={() => { confirmReplacement(false); void resetSession() }}>Replace session key</button>
          </ActionDialog>
        )}
      </div>
    </div>
  )
}
