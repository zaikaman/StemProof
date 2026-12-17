import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { Dialog } from '@stemproof/ui'
import type { PayoutWallet, WalletId, WalletOption } from '@stemproof/stellar'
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

export interface WalletContextValue {
  wallet: PayoutWallet | undefined
  options: WalletOption[]
  balance: string | undefined
  busy: boolean
  funding: boolean
  error: string
  pickerOpen: boolean
  setPickerOpen: (open: boolean) => void
  connect: (walletId: WalletId) => Promise<void>
  connectSession: () => Promise<void>
  disconnect: () => Promise<void>
  fundAccount: () => Promise<void>
  resetSession: () => Promise<void>
  refreshBalance: () => Promise<void>
  clearError: () => void
}

const WalletContext = createContext<WalletContextValue | null>(null)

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
  const [balance, setBalance] = useState<string>()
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
    try {
      const value = await activeWallet.balance()
      if (connectedRef.current === activeWallet) {
        setBalance(value ?? '0')
      }
    } catch (e) {
      if (connectedRef.current === activeWallet) {
        setError(issue(e))
      }
    }
  }, [])

  useEffect(() => {
    setBalance(undefined)
    if (!wallet) return
    let closed = false
    const check = () => {
      if (closed || isBrowserOffline()) return
      void wallet
        .balance()
        .then((v) => {
          if (!closed) setBalance(v ?? '0')
        })
        .catch((e) => {
          if (!closed) setError(issue(e))
        })
    }
    check()
    const timer = setInterval(check, 20000)
    const onOnline = () => check()
    window.addEventListener('online', onOnline)
    return () => {
      closed = true
      clearInterval(timer)
      window.removeEventListener('online', onOnline)
    }
  }, [wallet])

  const connect = useCallback(async (walletId: WalletId) => {
    setBusy(true)
    setError('')
    try {
      if (connectedRef.current) {
        await connectedRef.current.disconnect()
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
        await connectedRef.current.disconnect()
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
        await connectedRef.current.disconnect()
        connectedRef.current = undefined
        setWallet(undefined)
      }
      const { resetSessionWallet, connectWallet } = await import('@stemproof/stellar')
      await resetSessionWallet()
      const next = await connectWallet(() => {
        connectedRef.current = undefined
        setWallet(undefined)
      }, 'session')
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
      .then((restored) => {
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
        error,
        pickerOpen,
        setPickerOpen,
        connect,
        connectSession,
        disconnect,
        fundAccount,
        resetSession,
        refreshBalance,
        clearError: () => setError(''),
      }}
    >
      {children}
    </WalletContext.Provider>
  )
}

export function WalletBar() {
  const { wallet, options, balance, busy, pickerOpen, setPickerOpen, connect, connectSession, disconnect } =
    useWallet()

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
        <span className="sg-wallet-balance">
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
        className="fc-btn fc-btn-primary fc-btn-sm"
        disabled={busy}
        onClick={() => void connectSession()}
      >
        {busy ? 'Activating…' : 'Testnet wallet'}
      </button>
      <Dialog.Root open={pickerOpen} onOpenChange={setPickerOpen}>
        <Dialog.Trigger className="fc-btn fc-btn-secondary fc-btn-sm">Connect wallet</Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="scrim" />
          <Dialog.Content className="inspector sg-picker">
            <div className="sp-modal-head">
              <div>
                <Dialog.Title>Connect wallet</Dialog.Title>
                <Dialog.Description>
                  Activate an instant Testnet Session Wallet or connect an external Stellar wallet.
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

export function WalletStatusStrip() {
  const { wallet, balance, busy, funding, fundAccount, resetSession } = useWallet()
  if (!wallet) return null
  const offline = isBrowserOffline()

  return (
    <div className="sg-account-bar">
      <div className="sg-account-meta">
        <span className="sg-wallet-pill">
          {wallet.walletName}
        </span>
        <code className="sp-mono sg-account">{wallet.account}</code>
      </div>
      <div className="sg-row">
        {balance === '0' && !offline && (
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm"
            disabled={busy || funding}
            onClick={() => void fundAccount()}
          >
            {funding ? 'Funding…' : 'Fund Testnet account via Friendbot'}
          </button>
        )}
        {wallet.walletId === 'session' && (
          <button
            type="button"
            className="fc-btn fc-btn-ghost fc-btn-sm"
            disabled={busy || funding}
            onClick={() => void resetSession()}
          >
            New session key
          </button>
        )}
      </div>
    </div>
  )
}
