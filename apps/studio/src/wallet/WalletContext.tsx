import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  connectWallet,
  detectWallets,
  fundTestnetAccount,
  testnetAccountUrl,
  type PayoutWallet,
  type WalletId,
  type WalletOption,
} from '@stemproof/stellar'
import {
  Dialog,
  IconCopy,
  IconExternalLink,
  IconWallet,
  IconX,
  ListRowsSkeleton,
  Spinner,
  StatusBadge,
} from '@stemproof/ui'
import { formatXlm } from '../orders/money'
import { isLiveSite } from '../webOrigin'

interface OpenOptions {
  autoClose?: boolean
}

interface WalletContextValue {
  wallet: PayoutWallet | null
  balanceStroops: string | null | undefined
  busy: boolean
  funding: boolean
  error: string
  notice: string
  modalOpen: boolean
  options: WalletOption[]
  detecting: boolean
  openModal: (opts?: OpenOptions) => void
  closeModal: () => void
  connect: (walletId: WalletId) => Promise<PayoutWallet | null>
  disconnect: () => Promise<void>
  refreshBalance: () => Promise<void>
  fundTestnet: () => Promise<void>
}

const WalletContext = createContext<WalletContextValue | null>(null)

function shortAddress(address: string): string {
  return address.slice(0, 4) + '...' + address.slice(-4)
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const existing = useContext(WalletContext)
  return existing ? children : <WalletSession>{children}</WalletSession>
}

function WalletSession({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<PayoutWallet | null>(null)
  const [balanceStroops, setBalanceStroops] = useState<string | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [funding, setFunding] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [autoCloseOnConnect, setAutoCloseOnConnect] = useState(false)
  const [options, setOptions] = useState<WalletOption[]>([])
  const [detecting, setDetecting] = useState(false)
  const activeWallet = useRef<PayoutWallet | null>(null)
  const generation = useRef(0)

  const clearState = useCallback(() => {
    activeWallet.current = null
    setWallet(null)
    setBalanceStroops(undefined)
  }, [])

  useEffect(() => {
    return () => {
      generation.current++
      void activeWallet.current?.disconnect().catch(() => {})
      activeWallet.current = null
    }
  }, [])

  useEffect(() => {
    if (!modalOpen || wallet) return
    let active = true
    setDetecting(true)
    void detectWallets()
      .then((list) => {
        if (active) setOptions(list)
      })
      .finally(() => {
        if (active) setDetecting(false)
      })
    return () => {
      active = false
    }
  }, [modalOpen, wallet])

  const loadBalance = useCallback(async (target: PayoutWallet, id: number) => {
    try {
      const value = await target.balance()
      if (id === generation.current && activeWallet.current === target) {
        setBalanceStroops(value)
        setNotice('Balance updated.')
      }
    } catch {
      if (id === generation.current && activeWallet.current === target) {
        setBalanceStroops(undefined)
        setNotice('Connected to wallet. Testnet RPC balance could not be read right now.')
      }
    }
  }, [])

  const disconnect = useCallback(async () => {
    const id = ++generation.current
    const current = activeWallet.current
    clearState()
    setError('')
    setNotice('')
    if (current) {
      await current.disconnect().catch(() => {})
    }
    if (id === generation.current) setBusy(false)
  }, [clearState])

  const connect = useCallback(
    async (walletId: WalletId): Promise<PayoutWallet | null> => {
      const id = ++generation.current
      const previous = activeWallet.current
      clearState()
      setBusy(true)
      setError('')
      setNotice('Check your wallet prompt to approve the Stellar Testnet connection.')
      if (previous) await previous.disconnect().catch(() => {})
      try {
        const next = await connectWallet(() => {
          if (id !== generation.current) return
          generation.current++
          clearState()
          setNotice('Wallet disconnected or switched off Stellar Testnet. Reconnect to continue.')
        }, walletId)
        if (id !== generation.current) {
          await next.disconnect().catch(() => {})
          return null
        }
        activeWallet.current = next
        setWallet(next)
        setNotice('Connected on Stellar Testnet.')
        void loadBalance(next, id)
        if (autoCloseOnConnect) setModalOpen(false)
        return next
      } catch (err) {
        if (id === generation.current) {
          setNotice('')
          setError(
            err instanceof Error && err.message.includes('WalletChanged')
              ? 'Switch your wallet network to Stellar Testnet and try again.'
              : 'Connection cancelled or wallet unavailable. Make sure the extension is unlocked on Stellar Testnet.',
          )
        }
        return null
      } finally {
        if (id === generation.current) setBusy(false)
      }
    },
    [autoCloseOnConnect, clearState, loadBalance],
  )

  const refreshBalance = useCallback(async () => {
    const current = activeWallet.current
    if (!current) return
    const id = generation.current
    setError('')
    setNotice('Checking Testnet balance...')
    await loadBalance(current, id)

  }, [loadBalance])

  const fundTestnet = useCallback(async () => {
    const current = activeWallet.current
    if (!current) return
    const id = generation.current
    setFunding(true)
    setError('')
    setNotice('Requesting test XLM from Stellar Friendbot...')
    try {
      const ok = await fundTestnetAccount(current.account)
      if (id !== generation.current) return
      if (!ok) {
        setError('Friendbot could not fund this account right now. Try again in a moment.')
        setNotice('')
        return
      }
      setNotice('Testnet account funded. Refreshing balance...')
      await loadBalance(current, id)
    } catch {
      if (id === generation.current) {
        setNotice('')
        setError('Could not reach Stellar Friendbot. Check your connection and retry.')
      }
    } finally {
      if (id === generation.current) setFunding(false)
    }
  }, [loadBalance])

  const openModal = useCallback((opts?: OpenOptions) => {
    setError('')
    setNotice('')
    setAutoCloseOnConnect(Boolean(opts?.autoClose))
    setModalOpen(true)
  }, [])

  const closeModal = useCallback(() => {
    setModalOpen(false)
  }, [])

  return (
    <WalletContext.Provider
      value={{
        wallet,
        balanceStroops,
        busy,
        funding,
        error,
        notice,
        modalOpen,
        options,
        detecting,
        openModal,
        closeModal,
        connect,
        disconnect,
        refreshBalance,
        fundTestnet,
      }}
    >
      {children}
      {isLiveSite() && <WalletModal />}
    </WalletContext.Provider>
  )
}

export function useWallet(): WalletContextValue {
  const ctx = useContext(WalletContext)
  if (!ctx) {
    return {
      wallet: null,
      balanceStroops: undefined,
      busy: false,
      funding: false,
      error: '',
      notice: '',
      modalOpen: false,
      options: [],
      detecting: false,
      openModal: () => {},
      closeModal: () => {},
      connect: async () => null,
      disconnect: async () => {},
      refreshBalance: async () => {},
      fundTestnet: async () => {},
    }
  }
  return ctx
}

export function WalletTopbarButton() {
  const { wallet, balanceStroops, openModal } = useWallet()
  if (!isLiveSite()) return null
  if (wallet) {
    const funded = typeof balanceStroops === 'string' && BigInt(balanceStroops) > 0n
    return (
      <button
        type="button"
        className="fc-btn fc-btn-secondary sp-topbar-pill"
        aria-label={'Stellar wallet ' + wallet.account}
        title={wallet.walletName + ' · ' + wallet.account}
        onClick={() => openModal()}
      >
        <span className="sp-wallet-dot" data-funded={funded ? 'true' : 'false'} aria-hidden="true" />
        <IconWallet size={15} />
        <span className="sp-mono sp-topbar-label">{shortAddress(wallet.account)}</span>
      </button>
    )
  }
  return (
    <button
      type="button"
      className="fc-btn fc-btn-secondary sp-topbar-pill"
      aria-label="Connect Stellar wallet"
      onClick={() => openModal()}
    >
      <IconWallet size={15} />
      <span className="sp-topbar-label">Connect wallet</span>
    </button>
  )
}

function WalletModal() {
  const {
    wallet,
    balanceStroops,
    busy,
    funding,
    error,
    notice,
    modalOpen,
    options,
    detecting,
    closeModal,
    connect,
    disconnect,
    refreshBalance,
    fundTestnet,
  } = useWallet()
  const [copied, setCopied] = useState(false)

  async function copyAddress(account: string) {
    try {
      await navigator.clipboard.writeText(account)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopied(false)
    }
  }

  const funded = typeof balanceStroops === 'string' && BigInt(balanceStroops) > 0n
  const needsFunding = balanceStroops === null || balanceStroops === '0'

  return (
    <Dialog.Root
      open={modalOpen}
      onOpenChange={(open) => {
        if (!open) closeModal()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content className="inspector" aria-label="Stellar wallet">
          <div className="sp-modal-head">
            <div>
              <Dialog.Title>{wallet ? wallet.walletName : 'Connect Stellar wallet'}</Dialog.Title>
              <Dialog.Description>
                {wallet
                  ? 'Connected on Stellar Testnet. Test XLM has no cash value.'
                  : 'Use a Stellar testnet wallet to sign licenses and receive payments. Albedo supports checkout only.'}
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button type="button" className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm" aria-label="Close">
                <IconX size={15} />
              </button>
            </Dialog.Close>
          </div>

          {error && (
            <p role="alert" className="sp-alert sp-alert-fail mt-3">
              {error}
            </p>
          )}
          {notice && (
            <p role="status" className="sp-alert sp-alert-info mt-3">
              {notice}
            </p>
          )}

          {wallet ? (
            <>
              <div className="sp-modal-summary-card">
                <div className="sp-modal-kv">
                  <StatusBadge tone="info">Stellar Testnet</StatusBadge>
                  <StatusBadge tone={funded ? 'pass' : balanceStroops === undefined ? 'unknown' : 'warn'}>
                    {funded
                      ? formatXlm(balanceStroops) + ' XLM'
                      : balanceStroops === undefined
                        ? 'Balance pending'
                        : 'Unfunded'}
                  </StatusBadge>
                </div>
                <code>{wallet.account}</code>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    onClick={() => void copyAddress(wallet.account)}
                  >
                    <IconCopy size={13} />
                    {copied ? 'Copied' : 'Copy address'}
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    disabled={busy || funding}
                    onClick={() => void refreshBalance()}
                  >
                    {busy && <Spinner size={13} />}
                    Refresh balance
                  </button>
                  <a
                    className="sp-explorer-link"
                    href={testnetAccountUrl(wallet.account)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    Stellar Expert <IconExternalLink size={12} />
                  </a>
                </div>
              </div>

              {needsFunding && (
                <div className="sp-modal-summary-card">
                  <p className="sp-field-hint mb-2">
                    Activate this Testnet account with Friendbot before approving a checkout or enrollment.
                  </p>
                  <button
                    type="button"
                    className="fc-btn fc-btn-primary fc-btn-sm"
                    disabled={funding || busy}
                    onClick={() => void fundTestnet()}
                  >
                    {funding && <Spinner size={13} />}
                    {funding ? 'Funding with Friendbot...' : 'Fund with Friendbot (Testnet)'}
                  </button>
                </div>
              )}

              <div className="sp-modal-footer">
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    disabled={busy || funding}
                    onClick={() => void disconnect()}
                  >
                    Switch wallet
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-ghost fc-btn-sm"
                    disabled={busy || funding}
                    onClick={() => {
                      void disconnect()
                      closeModal()
                    }}
                  >
                    Disconnect
                  </button>
                </div>
                <Dialog.Close asChild>
                  <button type="button" className="fc-btn fc-btn-primary fc-btn-sm">
                    Done
                  </button>
                </Dialog.Close>
              </div>
            </>
          ) : (
            <>
              <div className="sp-modal-list" aria-busy={detecting}>
                {detecting && !options.length ? (
                  <ListRowsSkeleton
                    rows={3}
                    compact
                    thumb={false}
                    label="Checking installed Stellar wallets..."
                  />
                ) : (
                  options.map((option) => (
                    <div key={option.id} className="sp-modal-row">
                      <div className="sp-modal-row-main">
                        <div className="sp-modal-row-title">
                          <span>{option.name}</span>
                          {option.recommended && <StatusBadge tone="info">Recommended</StatusBadge>}
                          {option.id === 'albedo' ? (
                            <StatusBadge tone="neutral">Web</StatusBadge>
                          ) : option.available ? (
                            <StatusBadge tone="pass">Detected</StatusBadge>
                          ) : (
                            <StatusBadge tone="neutral">Not detected</StatusBadge>
                          )}
                        </div>
                        <p className="sp-field-hint mt-1">{option.summary}</p>
                      </div>
                      <div className="sp-modal-row-actions">
                        {option.available || option.id === 'albedo' ? (
                          <button
                            type="button"
                            className="fc-btn fc-btn-primary fc-btn-sm"
                            disabled={busy}
                            onClick={() => void connect(option.id)}
                          >
                            {busy && <Spinner size={13} />}
                            {busy ? 'Connecting...' : 'Connect'}
                          </button>
                        ) : (
                          <>
                            <a
                              className="fc-btn fc-btn-secondary fc-btn-sm"
                              href={option.url}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              Install <IconExternalLink size={12} />
                            </a>
                            <button
                              type="button"
                              className="fc-btn fc-btn-ghost fc-btn-sm"
                              disabled={busy}
                              onClick={() => void connect(option.id)}
                            >
                              Try
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
              <div className="sp-modal-footer">
                <span className="sp-field-hint">Network: Stellar Testnet</span>
                <Dialog.Close asChild>
                  <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm">
                    Cancel
                  </button>
                </Dialog.Close>
              </div>
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
