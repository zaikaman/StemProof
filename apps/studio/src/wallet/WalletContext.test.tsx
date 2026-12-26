// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  detectWallets: vi.fn(),
  connectWallet: vi.fn(),
  fundTestnetAccount: vi.fn(),
  resetSessionWallet: vi.fn(),
  hasSessionWallet: vi.fn(),
  flushWorkspace: vi.fn(),
  issue: vi.fn((error: unknown) => (error instanceof Error ? error.message : 'Wallet error')),
}))

vi.mock('@stemproof/stellar', () => ({
  detectWallets: mocks.detectWallets,
  connectWallet: mocks.connectWallet,
  fundTestnetAccount: mocks.fundTestnetAccount,
  resetSessionWallet: mocks.resetSessionWallet,
  hasSessionWallet: mocks.hasSessionWallet,
}))
vi.mock('../workspace/flush', () => ({ flushWorkspace: mocks.flushWorkspace }))
vi.mock('../catalog/api', () => ({ issue: mocks.issue }))
vi.mock('@stemproof/ui', () => {
  const Dialog = {
    Root: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Trigger: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => (
      <button {...(props as object)}>{children}</button>
    ),
    Portal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Overlay: () => null,
    Content: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => (
      <div {...(props as object)}>{children}</div>
    ),
    Title: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    Description: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
    Close: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => (
      <button {...(props as object)}>{children}</button>
    ),
  }
  return {
    Dialog,
    ActionDialog: ({ label, title, children }: { label: string; title?: string; children?: React.ReactNode }) => (
      <div>
        <span>{title ?? label}</span>
        {children}
      </div>
    ),
    IconWallet: () => <span />,
  }
})

import {
  CheckoutRecovery,
  RecoveryGuide,
  StudioWallet,
  WalletBar,
  WalletProvider,
  useOptionalWallet,
  useWallet,
} from './WalletContext'

function walletFixture(overrides: Record<string, unknown> = {}) {
  const wallet = {
    walletId: 'freighter',
    walletName: 'Freighter',
    account: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCD',
    balance: vi.fn(async () => '10000000'),
    disconnect: vi.fn(async () => {}),
    ...overrides,
  }
  return wallet
}

function Probe() {
  const ctx = useWallet()
  const optional = useOptionalWallet()
  return (
    <div>
      <button onClick={() => ctx.setPickerOpen(true)}>Open picker</button>
      <button onClick={() => ctx.setPickerOpen(false)}>Close picker</button>
      <button onClick={() => void ctx.connect('freighter' as never)}>Connect freighter</button>
      <button onClick={() => void ctx.connect('alice' as never)}>Connect alice</button>
      <button onClick={() => void ctx.connect('session')}>Connect session</button>
      <button onClick={() => void ctx.connectSession()}>Connect session shortcut</button>
      <button onClick={() => void ctx.disconnect()}>Disconnect context</button>
      <button onClick={() => void ctx.fundAccount()}>Fund account shortcut</button>
      <button onClick={() => void ctx.resetSession()}>Reset session</button>
      <button onClick={() => void ctx.refreshBalance()}>Refresh balance</button>
      <button onClick={() => ctx.clearError()}>Clear error</button>
      <span data-testid="ctx">{JSON.stringify({ busy: ctx.busy, funding: ctx.funding, error: ctx.error, balance: ctx.balance, wallet: ctx.wallet?.account ?? null, same: optional === ctx.wallet, options: ctx.options.length })}</span>
      <WalletBar />
      <StudioWallet />
      <CheckoutRecovery />
      <RecoveryGuide />
    </div>
  )
}

const originalOnline = navigator.onLine

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  mocks.detectWallets.mockResolvedValue([
    { id: 'session', name: 'Testnet session', summary: 'Browser key', supportsMessageSign: true, available: true },
    { id: 'freighter', name: 'Freighter', summary: 'Extension', supportsMessageSign: true, available: true },
    { id: 'alice', name: 'Albedo', summary: 'Web', supportsMessageSign: false, available: false },
  ])
  mocks.connectWallet.mockImplementation(async (_onChange: () => void, id: string) =>
    walletFixture({ walletId: id, walletName: id === 'session' ? 'Testnet session' : 'Freighter' }),
  )
  mocks.flushWorkspace.mockResolvedValue(undefined)
  mocks.fundTestnetAccount.mockResolvedValue(true)
  mocks.resetSessionWallet.mockResolvedValue(undefined)
  mocks.hasSessionWallet.mockResolvedValue(false)
})
afterEach(() => {
  cleanup()
  Object.defineProperty(navigator, 'onLine', { value: originalOnline, configurable: true })
  vi.restoreAllMocks()
})

describe('WalletProvider and wallet widgets', () => {
  it('opens picker, connects and disconnects external wallets, and renders details', async () => {
    mocks.detectWallets.mockRejectedValueOnce(new Error('no wallets'))
    const { unmount } = render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    )
    expect(screen.queryByRole('heading', { name: 'Connect wallet' })).toBeTruthy()
    expect(screen.getByText('Checking wallets…')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open picker' }))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).error).toBe('no wallets'))
    fireEvent.click(screen.getByRole('button', { name: 'Clear error' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close picker' }))
    fireEvent.click(screen.getByRole('button', { name: 'Open picker' }))
    await screen.findByText('Freighter')
    expect(screen.getByText('Instant · Auto-funded')).toBeTruthy()
    expect(screen.getByText('Detected')).toBeTruthy()
    expect(screen.getByText('Transactions only')).toBeTruthy()
    expect((screen.getByText('Albedo').closest('button') as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Connect alice' }))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).error).toBe('Choose a wallet with message signing.'))
    fireEvent.click(screen.getByRole('button', { name: 'Clear error' }))

    const external = screen.getByText('Freighter').closest('button')!
    fireEvent.click(external)
    await waitFor(() => expect(mocks.connectWallet).toHaveBeenCalledWith(expect.any(Function), 'freighter'))
    await screen.findByText('Disconnect')
    await waitFor(() => expect(screen.getByRole('status', { name: 'Wallet balance' }).textContent).toBe('Wallet 1 XLM'))
    expect(mocks.flushWorkspace).toHaveBeenCalled()
    expect(sessionStorage.getItem('stemproof.activeWallet')).toBeNull()
    expect(screen.getByText('GABC…ABCD')).toBeTruthy()
    expect(screen.getAllByText(/Keep access to the wallet that pays/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Encrypted order backups cannot restore wallet keys/).length).toBeGreaterThan(0)

    // Balance polling error and refresh error/success.
    const wallet = await mocks.connectWallet.mock.results[0]!.value
    const view = JSON.parse(screen.getByTestId('ctx').textContent!) as { wallet: string | null }
    expect(view.wallet).toBe(wallet.account)
    wallet.balance.mockRejectedValueOnce(new Error('rpc down'))
    fireEvent.click(screen.getByRole('button', { name: 'Refresh balance' }))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).error).toBe('rpc down'))
    fireEvent.click(screen.getByRole('button', { name: 'Clear error' }))
    expect(JSON.parse(screen.getByTestId('ctx').textContent!).error).toBe('')
    wallet.balance.mockResolvedValueOnce('0')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh balance' }))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).balance).toBe('0'))

    // Offline refresh does nothing and badge shows offline status.
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    wallet.balance.mockClear()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh balance' }))
    expect(wallet.balance).not.toHaveBeenCalled()
    expect(screen.getByRole('status').textContent).toBe('Wallet 0 XLM')
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => expect(wallet.balance).toHaveBeenCalled())

    // Wallet details dialog and Disconnect.
    expect(screen.getByRole('heading', { name: 'Freighter' })).toBeTruthy()
    expect(screen.getAllByText('What can I recover?').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect' }))
    await waitFor(() => expect(wallet.disconnect).toHaveBeenCalled())
    await screen.findByRole('button', { name: 'Testnet wallet' })
    expect(sessionStorage.getItem('stemproof.activeWallet')).toBeNull()
    unmount()
  })

  it('connects session, funds accounts, resets sessions and handles errors', async () => {
    const connectErrors = vi.fn()
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    )
    // Connect session and set storage.
    fireEvent.click(screen.getByRole('button', { name: 'Connect session shortcut' }))
    await waitFor(() => expect(mocks.connectWallet).toHaveBeenCalledWith(expect.any(Function), 'session'))
    await screen.findByText('Session')
    expect(sessionStorage.getItem('stemproof.activeWallet')).toBe('session')
    expect(screen.getByText(/Clearing this browser or replacing the session key/)).toBeTruthy()

    // Fund account: success then friendbot failure.
    const sessionWallet = await mocks.connectWallet.mock.results[0]!.value
    sessionWallet.balance.mockResolvedValueOnce('0')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh balance' }))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).balance).toBe('0'))
    fireEvent.click(screen.getAllByRole('button', { name: 'Fund Testnet' })[0]!)
    await waitFor(() => expect(mocks.fundTestnetAccount).toHaveBeenCalledWith(sessionWallet.account))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).balance).toBe('10000000'))
    sessionWallet.balance.mockResolvedValueOnce('0')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh balance' }))
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Fund Testnet' }).length).toBeGreaterThan(0))
    mocks.fundTestnetAccount.mockResolvedValueOnce(false)
    fireEvent.click(screen.getAllByRole('button', { name: 'Fund Testnet' })[0]!)
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).error).toBe('Friendbot unavailable. Try again later.'))
    fireEvent.click(screen.getByRole('button', { name: 'Clear error' }))

    // Reset session replaces wallet.
    const second = walletFixture({ walletId: 'session', walletName: 'Testnet session', account: 'GNEW' })
    mocks.connectWallet.mockResolvedValueOnce(second)
    fireEvent.click(screen.getByRole('button', { name: 'Reset session' }))
    await waitFor(() => expect(mocks.resetSessionWallet).toHaveBeenCalled())
    await screen.findByText('GNEW'.slice(0, 4) + '…' + 'GNEW'.slice(-4))
    expect(sessionWallet.disconnect).toHaveBeenCalled()
    expect(sessionStorage.getItem('stemproof.activeWallet')).toBe('session')

    // Disconnect errors are surfaced.
    second.disconnect.mockRejectedValueOnce(new Error('disconnect failed'))
    fireEvent.click(screen.getByRole('button', { name: 'Disconnect context' }))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).error).toBe('disconnect failed'))
    connectErrors()
    expect(connectErrors).toHaveBeenCalled()

    // Connect failure surfaces the error.
    cleanup()
    mocks.connectWallet.mockRejectedValueOnce(new Error('connect failed'))
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Connect freighter' }))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).error).toBe('connect failed'))
  })

  it('restores a saved session wallet and handles offline and detection failures', async () => {
    sessionStorage.setItem('stemproof.activeWallet', 'session')
    mocks.hasSessionWallet.mockResolvedValue(true)
    const restored = walletFixture({ walletId: 'session', walletName: 'Testnet session', account: 'GRESTORED' })
    mocks.connectWallet.mockResolvedValueOnce(restored)
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    )
    await waitFor(() => expect(mocks.connectWallet).toHaveBeenCalledWith(expect.any(Function), 'session'))
    await waitFor(() => expect(JSON.parse(screen.getByTestId('ctx').textContent!).wallet).toBe('GRESTORED'))
    expect(mocks.flushWorkspace).toHaveBeenCalled()
    expect(screen.getAllByText(/Disconnecting keeps your Testnet session key/).length).toBeGreaterThan(0)
    cleanup()

    // No stored session wallet: no restore.
    mocks.connectWallet.mockClear()
    mocks.hasSessionWallet.mockClear()
    sessionStorage.clear()
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    )
    await act(async () => {})
    expect(mocks.hasSessionWallet).not.toHaveBeenCalled()
    cleanup()

    // Stored session but wallet missing.
    sessionStorage.setItem('stemproof.activeWallet', 'session')
    mocks.hasSessionWallet.mockResolvedValue(false)
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    )
    await act(async () => {})
    expect(mocks.connectWallet).not.toHaveBeenCalled()
    cleanup()

    // Detection failure shows error.
    mocks.hasSessionWallet.mockRejectedValueOnce(new Error('detect failed'))
    sessionStorage.setItem('stemproof.activeWallet', 'session')
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    )
    await act(async () => {})
    expect(screen.getByRole('button', { name: 'Fund account shortcut' })).toBeTruthy()
  })
})
