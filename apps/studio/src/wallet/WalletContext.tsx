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
  CheckoutError,
  connectWallet,
  detectWallets,
  fundTestnetAccount,
  readWalletNetwork,
  testnetAccountUrl,
  type PayoutWallet,
  type WalletId,
  type WalletNetworkInfo,
  type WalletOption,
} from '@stemproof/stellar'
import {
  Dialog,
  IconArrowLeft,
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

export interface NetworkMismatch {
  walletId: WalletId
  walletName: string
  network: WalletNetworkInfo
}

interface OpenOptions {
  autoClose?: boolean
  networkGuide?: NetworkMismatch
}

interface WalletContextValue {
  wallet: PayoutWallet | null
  balanceStroops: string | null | undefined
  busy: boolean
  connectingId: WalletId | null
  funding: boolean
  checkingNetwork: boolean
  error: string
  notice: string
  modalOpen: boolean
  options: WalletOption[]
  detecting: boolean
  networkMismatch: NetworkMismatch | null
  openModal: (opts?: OpenOptions) => void
  closeModal: () => void
  connect: (walletId: WalletId) => Promise<PayoutWallet | null>
  disconnect: () => Promise<void>
  refreshBalance: () => Promise<void>
  fundTestnet: () => Promise<void>
  openNetworkGuide: (walletId: WalletId, walletName: string, network: WalletNetworkInfo) => void
  dismissNetworkGuide: () => void
  checkNetworkAndConnect: () => Promise<void>
}

export function extractNetworkMismatch(
  err: unknown,
  walletId: WalletId,
  options: readonly WalletOption[],
): NetworkMismatch | null {
  if (!(err instanceof CheckoutError) || err.code !== 'WalletChanged') return null
  const network = err.details?.network
  if (!network || network.isTestnet) return null
  const walletName = options.find((entry) => entry.id === walletId)?.name ?? 'Freighter / Varial'
  return { walletId, walletName, network }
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
  const [connectingId, setConnectingId] = useState<WalletId | null>(null)
  const [funding, setFunding] = useState(false)
  const [checkingNetwork, setCheckingNetwork] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [autoCloseOnConnect, setAutoCloseOnConnect] = useState(false)
  const [options, setOptions] = useState<WalletOption[]>([])
  const [detecting, setDetecting] = useState(false)
  const [networkMismatch, setNetworkMismatch] = useState<NetworkMismatch | null>(null)
  const activeWallet = useRef<PayoutWallet | null>(null)
  const generation = useRef(0)
  const autoConnecting = useRef(false)
  const busy = connectingId !== null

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

  const refreshOptions = useCallback(async (isActive?: () => boolean) => {
    setDetecting(true)
    try {
      const list = await detectWallets()
      if (!isActive || isActive()) setOptions(list)
    } finally {
      if (!isActive || isActive()) setDetecting(false)
    }
  }, [])

  useEffect(() => {
    if (!modalOpen || wallet) return
    let active = true
    void refreshOptions(() => active)
    return () => {
      active = false
    }
  }, [modalOpen, wallet, refreshOptions])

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
    setNetworkMismatch(null)
    if (current) {
      await current.disconnect().catch(() => {})
    }
    if (id === generation.current) setConnectingId(null)
  }, [clearState])

  const connect = useCallback(
    async (walletId: WalletId): Promise<PayoutWallet | null> => {
      const id = ++generation.current
      const previous = activeWallet.current
      clearState()
      setConnectingId(walletId)
      setError('')
      setNotice('Check your wallet prompt to approve the Stellar Testnet connection.')
      if (previous) await previous.disconnect().catch(() => {})
      const walletName =
        options.find((entry) => entry.id === walletId)?.name ??
        (walletId === 'varial' ? 'Freighter / Varial' : walletId)
      try {
        const next = await connectWallet(() => {
          if (id !== generation.current) return
          generation.current++
          clearState()
          setNotice('Wallet disconnected or switched off Stellar Testnet. Reconnect to continue.')
          void readWalletNetwork(walletId).then((info) => {
            if (info && !info.isTestnet) {
              setNetworkMismatch({ walletId, walletName, network: info })
            }
          })
        }, walletId)
        if (id !== generation.current) {
          await next.disconnect().catch(() => {})
          return null
        }
        activeWallet.current = next
        setWallet(next)
        setNetworkMismatch(null)
        setNotice('Connected on Stellar Testnet.')
        void loadBalance(next, id)
        if (autoCloseOnConnect) setModalOpen(false)
        return next
      } catch (err) {
        if (id === generation.current) {
          const mismatch = extractNetworkMismatch(err, walletId, options)
          if (mismatch) {
            setNotice('')
            setError('')
            setNetworkMismatch(mismatch)
          } else {
            setNetworkMismatch(null)
            setNotice('')
            setError(
              err instanceof Error && err.message.includes('WalletChanged')
                ? 'Wallet account or network changed. Confirm Stellar Testnet in your extension and try again.'
                : 'Connection cancelled or wallet unavailable. Unlock the extension on Stellar Testnet and try again.',
            )
          }
        }
        return null
      } finally {
        if (id === generation.current) setConnectingId(null)
      }
    },
    [autoCloseOnConnect, clearState, loadBalance, options],
  )

  useEffect(() => {
    if (!modalOpen || wallet || !networkMismatch) return
    let active = true
    let inFlight = false
    const target = networkMismatch

    const checkLive = async () => {
      if (!active || inFlight || autoConnecting.current || busy) return
      inFlight = true
      try {
        const info = await readWalletNetwork(target.walletId)
        if (!active || !info) return
        if (info.isTestnet) {
          autoConnecting.current = true
          setError('')
          setNotice('Stellar Testnet detected. Connecting...')
          try {
            await connect(target.walletId)
          } finally {
            autoConnecting.current = false
          }
        } else if (
          info.label !== target.network.label ||
          info.networkPassphrase !== target.network.networkPassphrase
        ) {
          setNetworkMismatch({ ...target, network: info })
        }
      } finally {
        inFlight = false
      }
    }

    const onFocus = () => {
      void checkLive()
    }
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkLive()
      }
    }

    const timer = setInterval(() => {
      void checkLive()
    }, 1500)
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      active = false
      clearInterval(timer)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [modalOpen, wallet, networkMismatch, busy, connect])

  const checkNetworkAndConnect = useCallback(async () => {
    if (!networkMismatch || busy || checkingNetwork) return
    setCheckingNetwork(true)
    setError('')
    try {
      const info = await readWalletNetwork(networkMismatch.walletId)
      if (info?.isTestnet) {
        setNotice('Stellar Testnet detected. Connecting...')
        setCheckingNetwork(false)
        await connect(networkMismatch.walletId)
        return
      }
      if (info && !info.isTestnet) {
        setNetworkMismatch({ ...networkMismatch, network: info })
        setError(
          'Still on ' +
            info.label +
            '. Select Test Net in ' +
            networkMismatch.walletName +
            ', then check again.',
        )
        return
      }
      setCheckingNetwork(false)
      await connect(networkMismatch.walletId)
    } finally {
      setCheckingNetwork(false)
    }
  }, [networkMismatch, busy, checkingNetwork, connect])

  const openNetworkGuide = useCallback(
    (walletId: WalletId, walletName: string, network: WalletNetworkInfo) => {
      setError('')
      setNotice('')
      setNetworkMismatch({ walletId, walletName, network })
    },
    [],
  )

  const dismissNetworkGuide = useCallback(() => {
    setError('')
    setNotice('')
    setNetworkMismatch(null)
    void refreshOptions()
  }, [refreshOptions])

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
    setNetworkMismatch(opts?.networkGuide ?? null)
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
        connectingId,
        funding,
        checkingNetwork,
        error,
        notice,
        modalOpen,
        options,
        detecting,
        networkMismatch,
        openModal,
        closeModal,
        connect,
        disconnect,
        refreshBalance,
        fundTestnet,
        openNetworkGuide,
        dismissNetworkGuide,
        checkNetworkAndConnect,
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
      connectingId: null,
      funding: false,
      checkingNetwork: false,
      error: '',
      notice: '',
      modalOpen: false,
      options: [],
      detecting: false,
      networkMismatch: null,
      openModal: () => {},
      closeModal: () => {},
      connect: async () => null,
      disconnect: async () => {},
      refreshBalance: async () => {},
      fundTestnet: async () => {},
      openNetworkGuide: () => {},
      dismissNetworkGuide: () => {},
      checkNetworkAndConnect: async () => {},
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

export interface NetworkSwitchGuideProps {
  mismatch: NetworkMismatch
  busy: boolean
  checking: boolean
  alternateWallet?: WalletOption | null | undefined
  onCheckAndConnect: () => void
  onUseAlternate?: (walletId: WalletId) => void
}

export function NetworkSwitchGuide({
  mismatch,
  busy,
  checking,
  alternateWallet,
  onCheckAndConnect,
  onUseAlternate,
}: NetworkSwitchGuideProps) {
  return (
    <div className="sp-modal-summary-card sp-network-guide">
      <div className="sp-modal-kv">
        <StatusBadge tone="warn">Current: {mismatch.network.label}</StatusBadge>
        <StatusBadge tone="info">Required: Stellar Testnet</StatusBadge>
      </div>
      <ol className="sp-network-steps">
        <li>
          <span className="sp-network-step-num" aria-hidden="true">
            1
          </span>
          <span>
            Click the <strong>{mismatch.walletName}</strong> icon in your browser toolbar.
          </span>
        </li>
        <li>
          <span className="sp-network-step-num" aria-hidden="true">
            2
          </span>
          <span>
            Open the <strong>Account</strong> menu (top left), then go to <strong>Settings</strong> and{' '}
            <strong>Network</strong>.
          </span>
        </li>
        <li>
          <span className="sp-network-step-num" aria-hidden="true">
            3
          </span>
          <span>
            Select <strong>Test Net</strong>. StemProof detects the change and connects automatically.
          </span>
        </li>
      </ol>
      <div className="sp-network-live" aria-live="polite">
        <Spinner size={13} />
        <span>Waiting for Stellar Testnet in {mismatch.walletName}...</span>
      </div>
      <div className="sp-network-actions">
        <button
          type="button"
          className="fc-btn fc-btn-primary fc-btn-sm"
          disabled={busy || checking}
          onClick={onCheckAndConnect}
        >
          {(busy || checking) && <Spinner size={13} />}
          {checking ? 'Checking network...' : busy ? 'Connecting...' : 'Check network & connect'}
        </button>
        {alternateWallet && onUseAlternate && (
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm"
            disabled={busy || checking}
            onClick={() => onUseAlternate(alternateWallet.id)}
          >
            Connect {alternateWallet.name} instead
          </button>
        )}
      </div>
    </div>
  )
}

export interface WalletOptionRowProps {
  option: WalletOption
  busy: boolean
  connecting: boolean
  onConnect: (walletId: WalletId) => void
  onSwitchToTestnet: (option: WalletOption) => void
}

export function WalletOptionRow({
  option,
  busy,
  connecting,
  onConnect,
  onSwitchToTestnet,
}: WalletOptionRowProps) {
  const wrongNetwork = option.available && option.network != null && !option.network.isTestnet
  const testnetReady = option.available && option.network?.isTestnet === true

  return (
    <div className="sp-modal-row">
      <div className="sp-modal-row-main">
        <div className="sp-modal-row-title">
          <span>{option.name}</span>
          {option.recommended && <StatusBadge tone="info">Recommended</StatusBadge>}
          {option.id === 'albedo' ? (
            <StatusBadge tone="neutral">Web</StatusBadge>
          ) : wrongNetwork && option.network ? (
            <StatusBadge tone="warn">On {option.network.label}</StatusBadge>
          ) : testnetReady ? (
            <StatusBadge tone="pass">Testnet ready</StatusBadge>
          ) : option.available ? (
            <StatusBadge tone="pass">Detected</StatusBadge>
          ) : (
            <StatusBadge tone="neutral">Not detected</StatusBadge>
          )}
        </div>
        <p className="sp-field-hint mt-1">{option.summary}</p>
      </div>
      <div className="sp-modal-row-actions">
        {wrongNetwork ? (
          <button
            type="button"
            className="fc-btn fc-btn-primary fc-btn-sm"
            disabled={busy}
            onClick={() => onSwitchToTestnet(option)}
          >
            Switch to Testnet
          </button>
        ) : option.available || option.id === 'albedo' ? (
          <button
            type="button"
            className="fc-btn fc-btn-primary fc-btn-sm"
            disabled={busy}
            onClick={() => onConnect(option.id)}
          >
            {connecting && <Spinner size={13} />}
            {connecting ? 'Connecting...' : 'Connect'}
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
              onClick={() => onConnect(option.id)}
            >
              {connecting && <Spinner size={13} />}
              {connecting ? 'Connecting...' : 'Try'}
            </button>
          </>
        )}
      </div>
    </div>
  )
}

function WalletModal() {
  const {
    wallet,
    balanceStroops,
    busy,
    connectingId,
    funding,
    checkingNetwork,
    error,
    notice,
    modalOpen,
    options,
    detecting,
    networkMismatch,
    closeModal,
    connect,
    disconnect,
    refreshBalance,
    fundTestnet,
    openNetworkGuide,
    dismissNetworkGuide,
    checkNetworkAndConnect,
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
  const alternateWallet = networkMismatch
    ? options.find(
        (option) =>
          option.id !== networkMismatch.walletId &&
          option.available &&
          option.supportsMessageSign,
      ) ?? null
    : null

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
              <Dialog.Title>
                {wallet
                  ? wallet.walletName
                  : networkMismatch
                    ? 'Switch wallet to Stellar Testnet'
                    : 'Connect Stellar wallet'}
              </Dialog.Title>
              <Dialog.Description>
                {wallet
                  ? 'Connected on Stellar Testnet. Test XLM has no cash value.'
                  : networkMismatch
                    ? 'StemProof uses Stellar Testnet so test XLM has no cash value. Browser wallets require switching networks inside the extension.'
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
          ) : networkMismatch ? (
            <>
              <NetworkSwitchGuide
                mismatch={networkMismatch}
                busy={busy}
                checking={checkingNetwork}
                alternateWallet={alternateWallet}
                onCheckAndConnect={() => void checkNetworkAndConnect()}
                onUseAlternate={(walletId) => void connect(walletId)}
              />
              <div className="sp-modal-footer">
                <button
                  type="button"
                  className="fc-btn fc-btn-ghost fc-btn-sm"
                  disabled={busy || checkingNetwork}
                  onClick={dismissNetworkGuide}
                >
                  <IconArrowLeft size={13} />
                  All wallets
                </button>
                <Dialog.Close asChild>
                  <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm">
                    Cancel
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
                    <WalletOptionRow
                      key={option.id}
                      option={option}
                      busy={busy}
                      connecting={connectingId === option.id}
                      onConnect={(walletId) => void connect(walletId)}
                      onSwitchToTestnet={(opt) => {
                        if (opt.network) openNetworkGuide(opt.id, opt.name, opt.network)
                      }}
                    />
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
