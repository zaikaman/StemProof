// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getDashboard: vi.fn(),
  issue: vi.fn((error: unknown) => (error instanceof Error ? error.message : String(error))),
  unlistStem: vi.fn(),
  updateMusicianProfile: vi.fn(),
  isPreviewOnly: vi.fn((stem: { grant: { allowedFlags: number } }) => (stem.grant.allowedFlags & 3) !== 3),
  saveEvidence: vi.fn(),
  wallet: { current: undefined as undefined | { account: string; signApproval: () => Promise<string> } },
  connectSession: vi.fn(),
  setPickerOpen: vi.fn(),
  connecting: false,
}))

vi.mock('../catalog/api', () => ({
  getDashboard: mocks.getDashboard,
  issue: mocks.issue,
  unlistStem: mocks.unlistStem,
  updateMusicianProfile: mocks.updateMusicianProfile,
  isPreviewOnly: mocks.isPreviewOnly,
}))
vi.mock('@stemproof/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stemproof/ui')>()
  return { ...actual, saveEvidence: mocks.saveEvidence }
})
vi.mock('../wallet/WalletContext', () => ({
  useWallet: () => ({
    wallet: mocks.wallet.current,
    connectSession: mocks.connectSession,
    setPickerOpen: mocks.setPickerOpen,
    busy: mocks.connecting,
  }),
}))
vi.mock('../catalog/RecordingCover', () => ({ RecordingCover: () => <span>Cover</span> }))
vi.mock('../catalog/Permissions', () => ({ MusicianRequests: () => <div data-testid="requests" /> }))
vi.mock('../catalog/MyReports', () => ({ MyReports: () => <div data-testid="reports" /> }))

import { MusicianDashboard } from './MusicianDashboard'
import type { Dashboard, Listing } from '../catalog/api'

const NOW = Date.now() / 1000
const ACCOUNT = 'GOWNER'
const ownerWallet = { account: ACCOUNT, signApproval: vi.fn(async () => 'sig') }

function listing(id: string, overrides: Record<string, unknown> = {}): Listing {
  return {
    id,
    title: id === 'l-1' ? 'Warm Drums' : id === 'l-2' ? 'Bright Keys' : id === 'l-3' ? 'Quiet Bass' : 'Old Horn',
    artistName: 'Mira',
    channels: 2,
    frames: 96000,
    active: true,
    grant: {
      networkId: 'n',
      checkout: 'c',
      nativeSac: 's',
      source: 'src-' + id,
      musician: 'm',
      payee: ACCOUNT,
      minPrice: '20000000',
      validFrom: String(NOW - 1000),
      validUntil: String(NOW + 10000),
      allowedFlags: 1023,
      agreementDigest: 'd',
      slot: 0,
    },
    grantSignature: 'sig',
    agreement: 'terms',
    salesCount: 2,
    earnedStroops: '40000000',
    ...overrides,
  } as never
}

function dashboard(overrides: Partial<Dashboard> = {}): Dashboard {
  return {
    profile: { displayName: 'Mira West', bio: 'Producer', genres: ['House', 'Lo-Fi'] },
    listings: [
      listing('l-1'),
      listing('l-2', { grant: { ...listing('l-2').grant, validFrom: String(NOW + 50000) } }),
      listing('l-3', { grant: { ...listing('l-3').grant, validUntil: String(NOW - 5000) } }),
      listing('l-4', { active: false }),
      listing('l-5', { grant: { ...listing('l-5').grant, validUntil: String(NOW + 2 * 86400) } }),
      listing('l-6', { grant: { ...listing('l-6').grant, allowedFlags: 0 }, title: 'Preview Only' }),
    ],
    bestSellers: [
      listing('l-1', { earnedStroops: '40000000' }),
      listing('l-2', { earnedStroops: '10000000' }),
    ],
    sales: [
      {
        stemId: 'l-1',
        stemTitle: 'Warm Drums',
        priceStroops: '20000000',
        createdAt: '2026-01-15T00:00:00.000Z',
        txHash: 'a'.repeat(64),
        orderId: 'order-1234',
        buyerWallet: 'Gbuyer',
        ledger: 12345,
      },
      {
        stemId: 'l-2',
        stemTitle: 'Bright Keys',
        priceStroops: '10000000',
        createdAt: '2026-02-15T00:00:00.000Z',
        txHash: 'b'.repeat(64),
        orderId: 'order-5678',
        buyerWallet: 'Gbuyer2',
        ledger: 23456,
      },
    ],
    totalEarnedStroops: '30000000',
    totalSalesCount: 2,
    ...overrides,
  } as unknown as Dashboard
}

beforeEach(() => {
  mocks.getDashboard.mockReset()
  mocks.unlistStem.mockReset()
  mocks.updateMusicianProfile.mockReset()
  mocks.saveEvidence.mockReset()
  mocks.connectSession.mockReset()
  mocks.setPickerOpen.mockReset()
  mocks.wallet.current = ownerWallet
  mocks.connecting = false
  mocks.getDashboard.mockResolvedValue(dashboard())
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('MusicianDashboard', () => {
  it('connects a wallet when opened without an account', async () => {
    render(<MusicianDashboard account={undefined} />)
    expect(screen.getByText('Open your artist profile')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Choose wallet/ }))
    expect(mocks.setPickerOpen).toHaveBeenCalledWith(true)
    mocks.connectSession.mockResolvedValueOnce(undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Use Testnet wallet' }))
    expect(mocks.connectSession).toHaveBeenCalled()
    mocks.connecting = true
    cleanup()
    render(<MusicianDashboard account={undefined} />)
    expect(screen.getByRole('button', { name: 'Activating…' })).toBeTruthy()
  })

  it('loads an owner dashboard, edits the profile and filters listings', async () => {
    render(<MusicianDashboard account={ACCOUNT} />)
    await screen.findByText('Mira West')
    expect(screen.getByText('Producer')).toBeTruthy()
    expect(screen.getByText('House')).toBeTruthy()
    expect(screen.getByText(/3 available/)).toBeTruthy()
    expect(screen.getByText(/1 scheduled/)).toBeTruthy()
    expect(screen.getByText(/1 expired/)).toBeTruthy()
    expect(screen.getByText(/1 unlisted/)).toBeTruthy()
    expect(screen.getByText('Preview only')).toBeTruthy()
    expect(screen.getByTestId('requests')).toBeTruthy()
    expect(screen.getByTestId('reports')).toBeTruthy()
    expect(screen.getByText('6 listings · 2 payouts')).toBeTruthy()

    // Profile edit validation and save.
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy()
    const form = document.querySelector('form.md-editor')!
    fireEvent.change(form.querySelector('input[name="genres"]')!, {
      target: { value: Array.from({ length: 9 }, (_, i) => 'g' + i).join(',') },
    })
    fireEvent.submit(form)
    await screen.findByText('Enter up to eight genres, each 40 characters or fewer.')
    fireEvent.change(form.querySelector('input[name="name"]')!, { target: { value: 'Mira Updated' } })
    fireEvent.change(form.querySelector('input[name="genres"]')!, { target: { value: ' House, House, Disco ' } })
    fireEvent.change(form.querySelector('input[name="bio"]')!, { target: { value: ' New bio ' } })
    mocks.updateMusicianProfile.mockResolvedValueOnce(undefined)
    fireEvent.submit(form)
    await waitFor(() => expect(mocks.updateMusicianProfile).toHaveBeenCalledWith(ownerWallet, {
      displayName: 'Mira Updated',
      bio: 'New bio',
      genres: ['House', 'Disco'],
    }))
    await waitFor(() => expect(mocks.getDashboard.mock.calls.length).toBeGreaterThanOrEqual(2))
    await screen.findByText('Mira West')
    fireEvent.click(screen.getByRole('button', { name: 'Edit profile' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('button', { name: 'Save profile' })).toBeNull()

    // Expiry window filter.
    const expiry = screen.getByLabelText('Listing expiry') as HTMLSelectElement
    fireEvent.change(expiry, { target: { value: '7' } })
    expect(screen.getByText(/expiring/)).toBeTruthy()
    expect(screen.getByText('Warm Drums')).toBeTruthy()
    fireEvent.change(expiry, { target: { value: '30' } })
    expect(screen.getByText('Preview Only')).toBeTruthy()
    fireEvent.change(expiry, { target: { value: '0' } })

    // Unlist cancel, failure and success.
    fireEvent.click(screen.getAllByLabelText('Unlist')[0]!)
    expect(screen.getByText(/Stop future sales of/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getAllByLabelText('Unlist')[0]!)
    mocks.unlistStem.mockRejectedValueOnce(new Error('Cannot unlist'))
    fireEvent.click(screen.getByRole('button', { name: 'Confirm unlist' }))
    await screen.findByText('Cannot unlist')
    mocks.unlistStem.mockResolvedValueOnce(undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Confirm unlist' }))
    await waitFor(() => expect(mocks.unlistStem).toHaveBeenCalledWith(ownerWallet, 'l-1', true, false))
    await waitFor(() => expect(mocks.getDashboard.mock.calls.length).toBeGreaterThanOrEqual(3))

    // Best sellers and payouts views.
    await screen.findByText('Mira West')
    fireEvent.click(screen.getByRole('button', { name: 'Best sellers' }))
    expect(screen.getByText('Best sellers by earnings')).toBeTruthy()
    expect(screen.getByLabelText('Warm Drums XLM earnings relative to the top XLM seller')).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Listings pagination' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Payouts' }))
    expect(screen.getByRole('heading', { name: 'Sales history' })).toBeTruthy()
    expect(screen.getByText(/3 Testnet XLM · 2 payouts/)).toBeTruthy()
    const recording = screen.getByLabelText('Recording') as HTMLSelectElement
    fireEvent.change(recording, { target: { value: 'l-1' } })
    expect(screen.getAllByText(/1 payout/).length).toBeGreaterThan(0)
    const from = screen.getByLabelText('Recorded from (UTC)')
    const to = screen.getByLabelText('Through (UTC)')
    fireEvent.change(from, { target: { value: '2026-01-01' } })
    fireEvent.change(to, { target: { value: '2026-01-31' } })
    expect(screen.getAllByText(/1 payout/).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByText('Export XLM CSV'))
    expect(mocks.saveEvidence).toHaveBeenCalledWith(
      'testnet-payouts-xlm.csv',
      expect.stringContaining('Warm Drums'),
      'text/csv;charset=utf-8',
    )
    fireEvent.click(screen.getByText(/Monthly earnings by recording/))
    expect(screen.getByText('2026-01')).toBeTruthy()
    fireEvent.change(from, { target: { value: '2030-01-01' } })
    expect(screen.getByText('No payouts match these filters.')).toBeTruthy()
  })

  it('shows errors, retries, non-owner views and empty states', async () => {
    mocks.getDashboard.mockRejectedValueOnce(new Error('Dashboard offline'))
    render(<MusicianDashboard account={ACCOUNT} />)
    await screen.findByText('Dashboard offline')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByText('Mira West')

    // Non-owner can view but not edit or unlist.
    mocks.wallet.current = { account: 'GVIEWER', signApproval: vi.fn(async () => 'sig') }
    mocks.getDashboard.mockResolvedValueOnce(dashboard())
    cleanup()
    render(<MusicianDashboard account={ACCOUNT} />)
    await screen.findByText('Mira West')
    expect(screen.queryByRole('button', { name: 'Edit profile' })).toBeNull()
    expect(screen.queryByLabelText('Unlist')).toBeNull()
    expect(screen.queryByTestId('requests')).toBeNull()
    expect(screen.queryByTestId('reports')).toBeNull()
    expect(screen.getByLabelText('Payout wallet')).toBeTruthy()

    // Empty dashboard for owner.
    mocks.wallet.current = ownerWallet
    mocks.getDashboard.mockResolvedValueOnce(dashboard({
      listings: [],
      bestSellers: [],
      sales: [],
      totalEarnedStroops: '0',
      totalSalesCount: 0,
    }))
    cleanup()
    render(<MusicianDashboard account={ACCOUNT} />)
    await screen.findByText('No recordings published for this wallet yet.')
    expect(screen.getByRole('link', { name: 'Publish recording' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Best sellers' }))
    expect(screen.getByText('No settled sales yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Payouts' }))
    expect(screen.getByText('Settled Testnet payments will appear here.')).toBeTruthy()
  })

  it('separates XLM and USDC totals, exports separate CSVs and displays mux routing IDs', async () => {
    const usdcAsset = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
    mocks.getDashboard.mockResolvedValueOnce(dashboard({
      totalsByAsset: { XLM: '20000000', USDC: '30000000' },
      listings: [
        listing('l-1'),
        listing('l-2', {
          title: 'Treasury Keys',
          grant: { ...listing('l-2').grant, asset: usdcAsset, payeeMuxId: '70002' },
          earnedStroops: '30000000',
        }),
      ],
      sales: [
        {
          stemId: 'l-1',
          stemTitle: 'Warm Drums',
          priceStroops: '20000000',
          createdAt: '2026-01-15T00:00:00.000Z',
          txHash: 'a'.repeat(64),
          orderId: 'order-1234',
          buyerWallet: 'Gbuyer',
          ledger: 12345,
        },
        {
          stemId: 'l-2',
          stemTitle: 'Treasury Keys',
          priceStroops: '30000000',
          createdAt: '2026-02-15T00:00:00.000Z',
          txHash: 'b'.repeat(64),
          orderId: 'order-5678',
          buyerWallet: 'Gbuyer2',
          ledger: 23456,
          asset: usdcAsset,
          payeeMuxId: '70002',
        },
      ],
      totalEarnedStroops: '20000000',
      totalSalesCount: 2,
    }))
    render(<MusicianDashboard account={ACCOUNT} />)
    await screen.findByText('Mira West')
    expect(screen.getAllByText('2 XLM').length).toBeGreaterThanOrEqual(1)
    expect(screen.getAllByText('3 USDC').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText(/W-routing 70002/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Payouts' }))
    expect(screen.getByText(/2 Testnet XLM · 3 Testnet USDC/)).toBeTruthy()
    expect(screen.getByText('ID 70002')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Export USDC CSV/ }))
    expect(mocks.saveEvidence).toHaveBeenCalledWith(
      'testnet-payouts-usdc.csv',
      expect.stringContaining('70002'),
      'text/csv;charset=utf-8',
    )
    fireEvent.change(screen.getByLabelText('Filter payouts by asset'), { target: { value: 'USDC' } })
    expect(screen.getByText(/0 Testnet XLM · 3 Testnet USDC/)).toBeTruthy()
  })

  it('ranks and scales XLM and USDC best sellers separately and omits listings pagination in Best sellers', async () => {
    const usdcAsset = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
    const manyListings = Array.from({ length: 12 }, (_, i) =>
      listing(`l-${i + 1}`, {
        title: `Stem ${i + 1}`,
        grant: { ...listing(`l-${i + 1}`).grant, ...(i === 1 ? { asset: usdcAsset } : {}) },
      }),
    )
    const xlmTop = listing('xlm-1', { title: 'Big Drums', salesCount: 2, earnedStroops: '50000000', asset: 'XLM' })
    const xlmSecond = listing('xlm-2', { title: 'Side Hat', salesCount: 1, earnedStroops: '25000000', asset: 'XLM' })
    const usdcTop = listing('usdc-1', {
      title: 'Vault Keys',
      salesCount: 1,
      earnedStroops: '25000000',
      asset: 'USDC',
      grant: { ...listing('usdc-1').grant, asset: usdcAsset },
    })
    const usdcSecond = listing('usdc-2', {
      title: 'Vault Bass',
      salesCount: 1,
      earnedStroops: '10000000',
      asset: 'USDC',
      grant: { ...listing('usdc-2').grant, asset: usdcAsset },
    })
    mocks.getDashboard.mockResolvedValueOnce(dashboard({
      listings: manyListings,
      totalsByAsset: { XLM: '75000000', USDC: '35000000' },
      bestSellers: [xlmTop, xlmSecond],
      bestSellersByAsset: {
        XLM: [xlmSecond, xlmTop],
        USDC: [usdcSecond, usdcTop],
      },
      totalEarnedStroops: '75000000',
      totalSalesCount: 5,
    }))

    render(<MusicianDashboard account={ACCOUNT} />)
    await screen.findByText('Mira West')
    expect(screen.getByRole('navigation', { name: 'Listings pagination' })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Best sellers' }))
    expect(screen.queryByRole('navigation', { name: 'Listings pagination' })).toBeNull()
    expect(screen.getByText('XLM and USDC earnings are ranked and scaled separately.')).toBeTruthy()

    const xlmTable = screen.getByRole('table', { name: 'Best sellers in XLM' })
    const usdcTable = screen.getByRole('table', { name: 'Best sellers in USDC' })
    expect(xlmTable.querySelectorAll('tbody tr')[0]?.textContent).toContain('Big Drums')
    expect(xlmTable.querySelectorAll('tbody tr')[1]?.textContent).toContain('Side Hat')
    expect(usdcTable.querySelectorAll('tbody tr')[0]?.textContent).toContain('Vault Keys')
    expect(usdcTable.querySelectorAll('tbody tr')[1]?.textContent).toContain('Vault Bass')

    const xlmTopMeter = screen.getByLabelText('Big Drums XLM earnings relative to the top XLM seller') as HTMLMeterElement
    const xlmSecondMeter = screen.getByLabelText('Side Hat XLM earnings relative to the top XLM seller') as HTMLMeterElement
    const usdcTopMeter = screen.getByLabelText('Vault Keys USDC earnings relative to the top USDC seller') as HTMLMeterElement
    const usdcSecondMeter = screen.getByLabelText('Vault Bass USDC earnings relative to the top USDC seller') as HTMLMeterElement
    expect(xlmTopMeter.getAttribute('value')).toBe('100')
    expect(xlmTopMeter.getAttribute('max')).toBe('100')
    expect(xlmSecondMeter.getAttribute('value')).toBe('50')
    expect(usdcTopMeter.getAttribute('value')).toBe('100')
    expect(usdcTopMeter.getAttribute('max')).toBe('100')
    expect(usdcSecondMeter.getAttribute('value')).toBe('40')
  })

  it('partitions legacy mixed bestSellers payloads and scales huge BigInt values without precision loss', async () => {
    const usdcAsset = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
    mocks.getDashboard.mockResolvedValueOnce(dashboard({
      bestSellers: [
        listing('xlm-big-1', { title: 'Giant XLM', salesCount: 1, earnedStroops: '10000000000000000000' }),
        listing('xlm-big-2', { title: 'Half XLM', salesCount: 1, earnedStroops: '5000000000000000000' }),
        listing('usdc-1', {
          title: 'Treasury Lead',
          salesCount: 1,
          earnedStroops: '25000000',
          grant: { ...listing('usdc-1').grant, asset: usdcAsset },
        }),
      ],
    }))

    render(<MusicianDashboard account={ACCOUNT} />)
    await screen.findByText('Mira West')
    fireEvent.click(screen.getByRole('button', { name: 'Best sellers' }))

    const xlmTopMeter = screen.getByLabelText('Giant XLM XLM earnings relative to the top XLM seller') as HTMLMeterElement
    const xlmHalfMeter = screen.getByLabelText('Half XLM XLM earnings relative to the top XLM seller') as HTMLMeterElement
    const usdcMeter = screen.getByLabelText('Treasury Lead USDC earnings relative to the top USDC seller') as HTMLMeterElement
    expect(xlmTopMeter.getAttribute('value')).toBe('100')
    expect(xlmHalfMeter.getAttribute('value')).toBe('50')
    expect(usdcMeter.getAttribute('value')).toBe('100')
  })
})
