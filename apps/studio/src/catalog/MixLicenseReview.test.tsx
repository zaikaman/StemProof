// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  testnetUsdcStatus: vi.fn(),
}))

vi.mock('@stemproof/stellar', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@stemproof/stellar')>()),
  testnetUsdcStatus: mocks.testnetUsdcStatus,
}))
vi.mock('./LicenseFace', () => ({
  LicenseFace: () => null,
  PayoutTotal: () => null,
}))
vi.mock('./MixLicense', () => ({
  RecordingRow: () => null,
}))
vi.mock('./Permissions', () => ({
  RequestPermission: () => null,
}))
vi.mock('../wallet/WalletContext', () => ({
  CheckoutRecovery: () => null,
}))

import { MixLicenseReview } from './MixLicenseReview'

function renderReview(overrides: Record<string, unknown> = {}) {
  const wallet = {
    account: 'GUSER',
    walletId: 'session',
    walletName: 'Testnet Session Wallet',
    sign: vi.fn(),
    signMessage: vi.fn(),
    signApproval: vi.fn(),
    funded: vi.fn(),
    balance: vi.fn(),
    disconnect: vi.fn(),
    ensureTestnetUsdc: vi.fn(async () => ({
      status: 'updated' as const,
      hash: 'c'.repeat(64),
      ledger: 99,
      addedTrustline: true,
      toppedUp: true,
    })),
  }
  const onUsdcReady = vi.fn()
  const licensing = { client: 'Northstar', campaign: 'Spring' }
  render(
    <MixLicenseReview
      manual={null}
      originalSession={{ sources: [], tracks: [], clips: [] }}
      session={{ sources: [], tracks: [], clips: [] }}
      projectName="Test"
      licensing={licensing}
      setLicensing={vi.fn()}
      selected={[]}
      prices={['1500000']}
      total={1_500_000n}
      mixedAssets={false}
      orderAssetSymbol="USDC"
      dates={undefined}
      useAt={undefined}
      outside={[]}
      dateError={false}
      dateReason=""
      wallets={1}
      issue=""
      ready
      pending={false}
      busy={false}
      wallet={wallet as never}
      account="GUSER"
      connect={null}
      password=""
      setPassword={vi.fn()}
      confirmed={undefined}
      setConfirmed={vi.fn()}
      requestStem={undefined}
      activeOffers={[]}
      onSetPermissions={vi.fn()}
      onOpenPicker={vi.fn()}
      onOpenOrders={vi.fn()}
      onCheckout={vi.fn()}
      onUsdcReady={onUsdcReady}
      run={vi.fn(async () => {})}
      {...overrides}
    />,
  )
  return { wallet, onUsdcReady }
}

describe('MixLicenseReview Testnet USDC setup', () => {
  beforeEach(() => {
    mocks.testnetUsdcStatus.mockReset()
  })
  afterEach(() => {
    cleanup()
  })

  it('offers one-click setup when the wallet lacks a USDC trustline and refreshes state', async () => {
    mocks.testnetUsdcStatus
      .mockResolvedValueOnce({
        funded: true,
        hasTrustline: false,
        authorized: false,
        balanceStroops: 0n,
        balance: '0',
        sequence: '1',
      })
      .mockResolvedValueOnce({
        funded: true,
        hasTrustline: true,
        authorized: true,
        balanceStroops: 20_000_000n,
        balance: '2.0000000',
        sequence: '2',
      })
    const { wallet, onUsdcReady } = renderReview()

    const button = await screen.findByRole('button', { name: 'Set up Testnet USDC' })
    fireEvent.click(button)

    await waitFor(() => expect(wallet.ensureTestnetUsdc).toHaveBeenCalledWith({ minStroops: 1_500_000n }))
    await screen.findByText('Testnet USDC is ready for checkout.')
    expect(onUsdcReady).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: 'Set up Testnet USDC' })).toBeNull()
  })

  it('offers top-up when balance is below order total and shows errors inline', async () => {
    mocks.testnetUsdcStatus.mockResolvedValueOnce({
      funded: true,
      hasTrustline: true,
      authorized: true,
      balanceStroops: 1_000_000n,
      balance: '0.1000000',
      sequence: '1',
    })
    const { wallet } = renderReview()
    wallet.ensureTestnetUsdc.mockRejectedValueOnce(new Error('Testnet USDC swap liquidity is unavailable right now. Try again later.'))

    const button = await screen.findByRole('button', { name: 'Top up Testnet USDC' })
    expect(screen.getByText(/Wallet has 0\.1 USDC; 0\.15 USDC needed\./)).toBeTruthy()
    fireEvent.click(button)

    expect((await screen.findByRole('alert')).textContent).toContain('swap liquidity')
    expect((screen.getByRole('button', { name: 'Top up Testnet USDC' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('shows unauthorized notice without a setup button', async () => {
    mocks.testnetUsdcStatus.mockResolvedValueOnce({
      funded: true,
      hasTrustline: true,
      authorized: false,
      balanceStroops: 0n,
      balance: '0',
      sequence: '1',
    })
    renderReview()
    await screen.findByText(/trustline is not authorized/i)
    expect(screen.queryByRole('button', { name: /(Set up|Top up) Testnet USDC/ })).toBeNull()
  })

  it('tolerates status check failures on mount and after setup', async () => {
    mocks.testnetUsdcStatus.mockRejectedValueOnce(new Error('horizon down'))
    renderReview()
    await waitFor(() => expect(mocks.testnetUsdcStatus).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('button', { name: /(Set up|Top up) Testnet USDC/ })).toBeNull()

    cleanup()
    mocks.testnetUsdcStatus
      .mockResolvedValueOnce({
        funded: true,
        hasTrustline: false,
        authorized: false,
        balanceStroops: 0n,
        balance: '0',
        sequence: '1',
      })
      .mockRejectedValueOnce(new Error('post-setup read lag'))
    const { onUsdcReady } = renderReview()
    fireEvent.click(await screen.findByRole('button', { name: 'Set up Testnet USDC' }))
    await screen.findByText('Testnet USDC is ready for checkout.')
    expect(onUsdcReady).toHaveBeenCalledTimes(1)
  })
})
