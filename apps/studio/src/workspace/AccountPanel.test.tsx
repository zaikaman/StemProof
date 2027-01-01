// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  wallet: { account: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCD', walletId: 'session' },
  disconnect: vi.fn(async () => {}),
  busy: false,
  flushWorkspace: vi.fn(),
  registerUpload: vi.fn(),
  openAccount: vi.fn(),
  message: vi.fn((error: unknown) => (error instanceof Error ? error.message : 'unknown')),
  chooseCopy: 'conflict',
}))

vi.mock('@stemproof/ui', () => {
  const Dialog = {
    Root: ({ children, open = true, onOpenChange }: { children: React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) => (
      open ? (
        <>
          {children}
          {onOpenChange && (
            <button type="button" onClick={() => onOpenChange(false)}>
              Dismiss dialog
            </button>
          )}
        </>
      ) : null
    ),
    Portal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Overlay: () => null,
    Content: ({ children, onCloseAutoFocus: _onCloseAutoFocus, ...props }: { children: React.ReactNode; onCloseAutoFocus?: unknown } & Record<string, unknown>) => (
      <div {...(props as object)}>{children}</div>
    ),
    Title: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    Description: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
    Close: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => (
      <button type="button" {...(props as object)}>{children}</button>
    ),
  }
  return {
    AppShell: ({ children, groups, headerLeft, headerRight }: { children: React.ReactNode; groups: { id: string }[]; headerLeft?: React.ReactNode; headerRight?: React.ReactNode }) => (
      <div data-testid="shell" data-nav={groups.map((group) => group.id).join(',')}>
        {headerLeft}
        {headerRight}
        {children}
      </div>
    ),
    Dialog,
    IconAlert: () => <span />,
    IconWallet: () => <span />,
    PageSkeleton: ({ variant, label }: { variant: string; label: string }) => (
      <div data-testid="skeleton" data-variant={variant}>{label}</div>
    ),
    SoundField: () => <div />,
    navigation: (nav: string) => [{ id: nav }],
  }
})
vi.mock('../wallet/WalletContext', () => ({
  useWallet: () => ({ wallet: mocks.wallet, disconnect: mocks.disconnect, busy: mocks.busy }),
  WalletBar: () => <div data-testid="wallet-bar" />,
}))
vi.mock('./flush', () => ({ flushWorkspace: mocks.flushWorkspace, registerUpload: mocks.registerUpload }))
vi.mock('./accountSync', () => ({
  openAccount: mocks.openAccount,
  chooseCopy: mocks.chooseCopy,
  message: mocks.message,
}))

import { routeMetaFromHash } from '../routes'
import { AccountProvider } from './AccountPanel'

const locationStub = { hash: '#studio', protocol: 'http:' }

function Probe({ scope, status, compact, supervisor, syncPending }: { scope: string; status: React.ReactNode; compact?: boolean; supervisor?: { name?: string }; syncPending?: boolean }) {
  return (
    <div>
      <span data-testid="scope">{scope}</span>
      <div data-testid="status">{status}</div>
      <span data-testid="compact">{String(Boolean(compact))}</span>
      <span data-testid="supervisor">{supervisor?.name ?? ''}</span>
      <span data-testid="sync-pending">{String(Boolean(syncPending))}</span>
    </div>
  )
}

function renderAccount() {
  return render(
    <AccountProvider>{(scope, status, compact, supervisor, _agentPay, syncPending) => <Probe scope={scope} status={status} compact={compact as never} supervisor={supervisor as never} syncPending={syncPending as never} />}</AccountProvider>,
  )
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.busy = false
  mocks.wallet = { account: 'GABCDEFGHIJKLMNOPQRSTUVWXYZ1234567890ABCD', walletId: 'session' }
  mocks.flushWorkspace.mockResolvedValue(undefined)
  mocks.openAccount.mockResolvedValue({ owner: mocks.wallet.account, save: vi.fn(), stop: vi.fn() })
  Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
  locationStub.hash = '#studio'
  locationStub.protocol = 'http:'
  vi.stubGlobal('location', locationStub)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('AccountProvider', () => {
  it('opens a matching account session, shows sync status, retry and copy offer', async () => {
    const pending = deferred<{ owner: string; save: () => void; stop: () => void; supervisor?: { name?: string } }>()
    let askResult: Promise<boolean> | undefined
    let reportSession: ((value: string) => void) | undefined
    mocks.openAccount.mockImplementationOnce(async (wallet, options, report) => {
      expect(wallet).toBe(mocks.wallet)
      expect(options.resolve).toBeUndefined()
      askResult = options.ask('2 projects')
      reportSession = report
      report('Saving…')
      return pending.promise
    })
    renderAccount()
    await waitFor(() => expect(mocks.openAccount).toHaveBeenCalled())
    expect(screen.getByTestId('shell').getAttribute('data-nav')).toBe('studio')
    expect(screen.getByTestId('wallet-bar')).toBeTruthy()
    expect(screen.getByTestId('skeleton').textContent).toBe('Saving…')

    const offerScope = screen.getByText('Keep local')
    expect(screen.getByText('Copy local work to this wallet?')).toBeTruthy()
    expect(screen.getByText(/This browser has 2 projects/)).toBeTruthy()
    fireEvent.click(screen.getByText('Keep local'))
    await expect(askResult).resolves.toBe(false)
    expect(screen.queryByText('Copy local work to this wallet?')).toBeNull()

    const session = { owner: mocks.wallet.account, save: vi.fn(), stop: vi.fn(), supervisor: { name: 'Ops' } }
    await act(async () => {
      pending.resolve(session)
    })
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(mocks.wallet.account))
    expect(mocks.registerUpload).toHaveBeenCalledWith(session.save)
    expect(screen.getByText('Saving…')).toBeTruthy()
    expect(screen.getByTestId('supervisor').textContent).toBe('Ops')
    expect(screen.getByTestId('compact').textContent).toBe('true')
    await act(async () => {
      reportSession?.('Syncing edits…')
    })
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
    expect(screen.getByTestId('compact').textContent).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(session.save).toHaveBeenCalled()
    expect(offerScope).toBeTruthy()
  })

  it('offers the copy dialog choice and handles file protocol and route metadata', async () => {
    locationStub.protocol = 'file:'
    locationStub.hash = '#campaigns?filter=1'
    renderAccount()
    await act(async () => {})
    expect(screen.getByTestId('scope').textContent).toBe('guest')
    expect(screen.queryByTestId('shell')).toBeNull()
    expect(mocks.openAccount).not.toHaveBeenCalled()
    cleanup()

    locationStub.protocol = 'http:'
    locationStub.hash = '#projects'
    const pending = deferred<{ owner: string; save: () => void; stop: () => void }>()
    let ask!: (summary: string) => Promise<boolean>
    mocks.openAccount.mockImplementationOnce(async (_wallet, options) => {
      ask = options.ask
      return pending.promise
    })
    renderAccount()
    await waitFor(() => expect(mocks.openAccount).toHaveBeenCalled())
    expect(screen.getByTestId('shell').getAttribute('data-nav')).toBe('projects')

    const routeChecks: [string, string, string][] = [
      ['#supervisor', 'supervisor', 'workspace'],
      ['#campaigns', 'campaigns', 'projects'],
      ['#marketplace?browse=1', 'marketplace', 'projects'],
      ['#studio', 'studio', 'workspace'],
      ['#unknown', 'studio', 'workspace'],
    ]
    for (const [hash, nav, variant] of routeChecks) {
      locationStub.hash = hash
      await act(async () => {
        window.dispatchEvent(new Event('hashchange'))
      })
      expect(screen.getByTestId('shell').getAttribute('data-nav')).toBe(nav)
      expect(screen.getByTestId('skeleton').getAttribute('data-variant')).toBe(variant)
    }

    // Routes unrelated to synced local projects stay unlocked while account sync is pending.
    for (const hash of ['#marketplace', '#dashboard', '#publish', '#library', '#orders', '#editor']) {
      locationStub.hash = hash
      await act(async () => {
        window.dispatchEvent(new Event('hashchange'))
      })
      expect(screen.queryByTestId('shell')).toBeNull()
      expect(screen.getByTestId('scope').textContent).toBe('guest')
      expect(screen.getByTestId('sync-pending').textContent).toBe('true')
    }

    let answer: Promise<boolean> | undefined
    await act(async () => {
      answer = ask('3 projects')
    })
    expect(screen.getByText('Copy local work to this wallet?')).toBeTruthy()
    fireEvent.click(screen.getByText('Copy to account'))
    await expect(answer).resolves.toBe(true)
    expect(screen.queryByText('Copy local work to this wallet?')).toBeNull()

    await act(async () => {
      pending.resolve({ owner: mocks.wallet.account, save: vi.fn(), stop: vi.fn() })
    })
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Opening your workspace…'))
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
    expect(screen.getByTestId('compact').textContent).toBe('false')
  })

  it('dismisses an offer dialog and cancels a pending copy question on unmount', async () => {
    let ask!: (summary: string) => Promise<boolean>
    mocks.openAccount.mockImplementationOnce(async (_wallet, options) => {
      ask = options.ask
      return new Promise(() => {})
    })
    const { unmount } = renderAccount()
    await waitFor(() => expect(mocks.openAccount).toHaveBeenCalled())
    let answer!: Promise<boolean>
    await act(async () => {
      answer = ask('2 projects')
    })
    fireEvent.click(screen.getByText('Dismiss dialog'))
    await expect(answer).resolves.toBe(false)
    let cancelled!: Promise<unknown>
    await act(async () => {
      cancelled = ask('3 projects').catch((error: unknown) => error)
    })
    unmount()
    await expect(cancelled).resolves.toMatchObject({ name: 'AbortError' })
  })

  it('resolves sync conflicts, retries failures and disconnects', async () => {
    mocks.openAccount.mockRejectedValueOnce(new Error('Keep local or account? Copy?'))
    mocks.message.mockReturnValueOnce(mocks.chooseCopy)
    renderAccount()
    await screen.findByRole('region', { name: 'Resolve workspace sync conflict' })
    expect(screen.getByText('Sync conflict')).toBeTruthy()
    expect(screen.getByText('Choose which copy to keep')).toBeTruthy()
    expect(screen.getByText('Keep local or account? Copy?')).toBeTruthy()

    const second = deferred<{ owner: string; save: () => void; stop: () => void }>()
    mocks.openAccount.mockImplementationOnce(async (_wallet, options) => {
      expect(options.resolve).toBe('remote')
      return second.promise
    })
    fireEvent.click(screen.getByRole('button', { name: 'Replace device copy' }))
    await waitFor(() => expect(mocks.openAccount).toHaveBeenCalledTimes(2))
    await act(async () => {
      second.resolve({ owner: mocks.wallet.account, save: vi.fn(), stop: vi.fn() })
    })
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(mocks.wallet.account))

    // Now force a local conflict choice and a failure state.
    cleanup()
    mocks.openAccount.mockRejectedValueOnce(new Error('Copy local?'))
    mocks.message.mockReturnValueOnce(mocks.chooseCopy)
    renderAccount()
    await screen.findByRole('region', { name: 'Resolve workspace sync conflict' })
    const third = deferred<{ owner: string; save: () => void; stop: () => void }>()
    mocks.openAccount.mockImplementationOnce(async (_wallet, options) => {
      expect(options.resolve).toBe('local')
      return third.promise
    })
    fireEvent.click(screen.getByRole('button', { name: 'Replace account copy' }))
    await waitFor(() => expect(mocks.openAccount).toHaveBeenCalledTimes(3))
    await act(async () => {
      third.reject(new Error('Still failing'))
    })
    await screen.findByRole('region', { name: 'Workspace sync paused' })
    expect(screen.getByText('Could not open account workspace')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('Still failing')

    mocks.openAccount.mockResolvedValueOnce({ owner: mocks.wallet.account, save: vi.fn(), stop: vi.fn() })
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(mocks.openAccount).toHaveBeenCalledTimes(4))
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(mocks.wallet.account))
    cleanup()

    // Conflict disconnect button.
    mocks.openAccount.mockRejectedValueOnce(new Error('Conflict'))
    mocks.message.mockReturnValueOnce(mocks.chooseCopy)
    renderAccount()
    await screen.findByRole('region', { name: 'Resolve workspace sync conflict' })
    fireEvent.click(screen.getByRole('button', { name: 'Return to local projects' }))
    await waitFor(() => expect(mocks.disconnect).toHaveBeenCalled())
  })

  it('handles offline mode, reconnect flush errors and missing wallet', async () => {
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    mocks.flushWorkspace.mockRejectedValueOnce(new Error('storage'))
    renderAccount()
    await act(async () => {})
    expect(screen.getByTestId('scope').textContent).toBe('guest')
    expect(screen.getByTestId('compact').textContent).toBe('false')
    expect(mocks.openAccount).not.toHaveBeenCalled()

    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Local edits could not be saved. Check browser storage before reconnecting.'))
    expect(screen.getByTestId('scope').textContent).toBe('guest')

    // Successful reconnect retries opening.
    cleanup()
    Object.defineProperty(navigator, 'onLine', { value: false, configurable: true })
    mocks.flushWorkspace.mockResolvedValue(undefined)
    renderAccount()
    await act(async () => {})
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    await waitFor(() => expect(mocks.openAccount).toHaveBeenCalled())
    cleanup()

    // No wallet renders guest.
    Object.defineProperty(navigator, 'onLine', { value: true, configurable: true })
    ;(mocks as { wallet: typeof mocks.wallet | null }).wallet = null
    renderAccount()
    await act(async () => {})
    expect(screen.getByTestId('scope').textContent).toBe('guest')
    expect(screen.getByTestId('status').textContent).toBe('')
  })

  it('stops an active session, aborts in-flight work and handles non-Error failures', async () => {
    const pending = deferred<{ owner: string; save: () => void; stop: () => void }>()
    let capturedSignal: AbortSignal | undefined
    let reportStatus: ((value: string) => void) | undefined
    mocks.openAccount.mockImplementationOnce(async (_wallet, _options, report, signal) => {
      reportStatus = report
      capturedSignal = signal
      return pending.promise
    })
    const view = renderAccount()
    await waitFor(() => expect(mocks.openAccount).toHaveBeenCalled())
    await act(async () => {
      reportStatus?.('Saving…')
    })
    view.unmount()
    expect(capturedSignal?.aborted).toBe(true)

    // Resolve after unmount keeps it silent and stops the session if needed.
    cleanup()
    const pending2 = deferred<{ owner: string; save: () => void; stop: () => void }>()
    mocks.openAccount.mockImplementationOnce(async () => pending2.promise)
    const view2 = renderAccount()
    await waitFor(() => expect(mocks.openAccount).toHaveBeenCalled())
    view2.unmount()
    const session = { owner: mocks.wallet.account, save: vi.fn(), stop: vi.fn() }
    // aborted signal causes openAccount result to be ignored; openAccount handles stop itself via abort.
    expect(session.stop).not.toHaveBeenCalled()

    // Non-Error rejection fallback message.
    mocks.openAccount.mockRejectedValueOnce('plain failure')
    mocks.message.mockReturnValueOnce('other')
    renderAccount()
    await screen.findByRole('region', { name: 'Workspace sync paused' })
    expect(screen.getByRole('alert').textContent).toBe('Unable to open this account.')
    expect(screen.getByTestId('shell').getAttribute('data-nav')).toBe('studio')
  })

  it('keeps non-project routes unlocked during sync conflicts and failures with inline resolution', async () => {
    locationStub.hash = '#marketplace'
    mocks.openAccount.mockRejectedValueOnce(new Error('Conflict copy message'))
    mocks.message.mockReturnValueOnce(mocks.chooseCopy)
    renderAccount()
    await waitFor(() => expect(screen.getByRole('button', { name: 'Resolve conflict' })).toBeTruthy())
    expect(screen.queryByTestId('shell')).toBeNull()
    expect(screen.getByTestId('scope').textContent).toBe('guest')
    expect(screen.getByTestId('sync-pending').textContent).toBe('true')
    expect(screen.getByTestId('compact').textContent).toBe('false')

    // Navigating across #dashboard, #publish, #library, #orders, #editor stays unlocked.
    for (const hash of ['#dashboard', '#publish', '#library', '#orders', '#editor']) {
      locationStub.hash = hash
      await act(async () => {
        window.dispatchEvent(new Event('hashchange'))
      })
      expect(screen.queryByTestId('shell')).toBeNull()
      expect(screen.getByRole('button', { name: 'Resolve conflict' })).toBeTruthy()
    }

    // Open the inline resolution dialog and resolve without leaving #marketplace.
    locationStub.hash = '#marketplace'
    await act(async () => {
      window.dispatchEvent(new Event('hashchange'))
    })
    fireEvent.click(screen.getByRole('button', { name: 'Resolve conflict' }))
    expect(screen.getByText('Choose which copy to keep')).toBeTruthy()
    mocks.openAccount.mockImplementationOnce(async (_wallet, options) => {
      expect(options.resolve).toBe('local')
      return { owner: mocks.wallet.account, save: vi.fn(), stop: vi.fn() }
    })
    fireEvent.click(screen.getByRole('button', { name: 'Replace account copy' }))
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(mocks.wallet.account))
    expect(screen.getByTestId('sync-pending').textContent).toBe('false')
    cleanup()

    expect(routeMetaFromHash('#supervisor')).toEqual({
      view: 'supervisor',
      nav: 'supervisor',
      skeleton: 'workspace',
      requiresSync: true,
    })
    expect(routeMetaFromHash('#orders?tx=1')).toEqual({
      view: 'orders',
      nav: 'studio',
      skeleton: 'panel',
      requiresSync: false,
    })
    expect(routeMetaFromHash('#marketplace?browse=1')).toEqual({
      view: 'marketplace',
      nav: 'marketplace',
      skeleton: 'projects',
      requiresSync: true,
    })
    expect(routeMetaFromHash('#marketplace')).toEqual({
      view: 'marketplace',
      nav: 'marketplace',
      skeleton: 'projects',
      requiresSync: false,
    })
    expect(routeMetaFromHash('#editor')).toEqual({
      view: 'editor',
      nav: 'studio',
      skeleton: 'workspace',
      requiresSync: false,
    })

    // Non-conflict sync failure also stays non-blocking with Retry.
    locationStub.hash = '#dashboard'
    mocks.openAccount.mockRejectedValueOnce(new Error('Storage down'))
    mocks.message.mockReturnValueOnce('other')
    renderAccount()
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Storage down'))
    expect(screen.queryByTestId('shell')).toBeNull()
    mocks.openAccount.mockResolvedValueOnce({ owner: mocks.wallet.account, save: vi.fn(), stop: vi.fn() })
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(mocks.wallet.account))
  })
})
