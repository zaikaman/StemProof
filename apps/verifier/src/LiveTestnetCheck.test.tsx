// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  runLiveTestnetCheck: vi.fn(),
}))

vi.mock('@stemproof/demo-fixtures', () => ({
  runLiveTestnetCheck: mocks.runLiveTestnetCheck,
}))

vi.mock('./Payments', () => ({
  amount: (stroops: string) => {
    const s = stroops.padStart(8, '0')
    const fraction = s.slice(-7).replace(/0+$/, '')
    return s.slice(0, -7) + (fraction ? '.' + fraction : '') + ' XLM'
  },
}))

vi.mock('@stemproof/ui', () => ({
  Fingerprint: ({ value, label }: { value: string; label: string }) => (
    <span data-testid={label}>{value}</span>
  ),
  StatusBadge: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
  Spinner: () => <span aria-hidden="true" />,
  IconExternalLink: () => <span aria-hidden="true" />,
  IconRefresh: () => <span aria-hidden="true" />,
  IconX: () => <span aria-hidden="true" />,
}))

const sampleHash = 'b'.repeat(64)
const sampleResult = {
  txHash: sampleHash,
  ledger: 6501234,
  payer: 'GBURNER1234567890123456789012345678901234567890123456789',
  checkout: 'CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD',
  orderId: 'c'.repeat(64),
  orderDigest: 'd'.repeat(64),
  feeStroops: '72383',
  totalStroops: '90000000',
  confirmedAt: '2026-12-30T06:10:00.000Z',
  explorerUrl: `https://stellar.expert/explorer/testnet/tx/${sampleHash}`,
  contractUrl: 'https://lab.stellar.org/r/testnet/contract/CC4NM2E74CT7I7IJDOL4G2AP3VG2P53AA5W5ZH55Y5GUVCQXEMKQGFUD',
  transfers: [
    { slot: 0, label: 'Drums', payee: 'GDDIOI6U2EYQJX3GUDZ2DVE6ACAP3MD6FCNLABBVIHAQ5AE3OEMLQQB4', price: '20000000', created: false },
    { slot: 1, label: 'Bass', payee: 'GDMSS53BE4LMG3SELTY2J2FOAYKKHX737COSVUUKKWOWCKEYEI2TP7KM', price: '30000000', created: false },
    { slot: 2, label: 'Keys', payee: 'GDSCA46T5JPP5FFALEIUMDTSG4WCX7RH6U2YZ3JWGTQT3DL27VSTN6VB', price: '40000000', created: false },
  ],
}

function Harness() {
  const live = useLiveTestnetCheck()
  return (
    <div>
      <LiveTestnetCheckButton live={live} />
      <LiveTestnetCheckPanel live={live} />
    </div>
  )
}

let useLiveTestnetCheck: typeof import('./LiveTestnetCheck').useLiveTestnetCheck
let LiveTestnetCheckButton: typeof import('./LiveTestnetCheck').LiveTestnetCheckButton
let LiveTestnetCheckPanel: typeof import('./LiveTestnetCheck').LiveTestnetCheckPanel
let LIVE_CHECK_COOLDOWN_MS: number

beforeEach(async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-30T06:10:00.000Z'))
  localStorage.clear()
  mocks.runLiveTestnetCheck.mockReset()
  vi.resetModules()
  const mod = await import('./LiveTestnetCheck')
  useLiveTestnetCheck = mod.useLiveTestnetCheck
  LiveTestnetCheckButton = mod.LiveTestnetCheckButton
  LiveTestnetCheckPanel = mod.LiveTestnetCheckPanel
  LIVE_CHECK_COOLDOWN_MS = mod.LIVE_CHECK_COOLDOWN_MS
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('LiveTestnetCheck', () => {
  it('runs a live check, streams stage text, shows Stellar Expert receipt and enforces cooldown', async () => {
    let resolveRun!: (value: typeof sampleResult) => void
    mocks.runLiveTestnetCheck.mockImplementationOnce(
      ({ onProgress }: { onProgress: (stage: string) => void }) => {
        onProgress('funding')
        return new Promise((resolve) => {
          resolveRun = resolve
        })
      },
    )

    render(<Harness />)
    const button = screen.getByRole('button', { name: 'Run fresh Testnet check' })
    fireEvent.click(button)
    expect(mocks.runLiveTestnetCheck).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('status').textContent).toContain('Funding disposable account via Friendbot')
    expect((screen.getByRole('button', { name: 'Running Testnet check…' }) as HTMLButtonElement).disabled).toBe(true)

    await act(async () => {
      resolveRun(sampleResult)
      await Promise.resolve()
    })

    expect(screen.getByText('Fresh atomic checkout confirmed')).toBeTruthy()
    expect(screen.getByText(/Ledger 6501234/)).toBeTruthy()
    expect(screen.getByText(/9 XLM across 3 payouts/)).toBeTruthy()
    const expertLink = screen.getByRole('link', { name: 'View on Stellar Expert' })
    expect(expertLink.getAttribute('href')).toBe(sampleResult.explorerUrl)
    expect(screen.getByText('Drums')).toBeTruthy()
    expect(screen.getByText('Bass')).toBeTruthy()
    expect(screen.getByText('Keys')).toBeTruthy()

    // Cooldown prevents immediate re-submission.
    const cooldownButton = screen.getByRole('button', { name: /Wait \d+s to run again/ }) as HTMLButtonElement
    expect(cooldownButton.disabled).toBe(true)
    fireEvent.click(cooldownButton)
    expect(mocks.runLiveTestnetCheck).toHaveBeenCalledTimes(1)

    // Dismissing the receipt keeps the cooldown active.
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss live check result' }))
    expect(screen.queryByText('Fresh atomic checkout confirmed')).toBeNull()

    // Advancing past cooldown re-enables the button.
    act(() => {
      vi.advanceTimersByTime(LIVE_CHECK_COOLDOWN_MS + 1000)
    })
    expect((screen.getByRole('button', { name: 'Run fresh Testnet check' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('persists cooldown across remounts and surfaces errors with Stellar Expert links', async () => {
    localStorage.setItem('stemproof.liveTestnetCheckUntil', String(Date.now() + 25_000))
    const { unmount } = render(<Harness />)
    expect((screen.getByRole('button', { name: 'Wait 25s to run again' }) as HTMLButtonElement).disabled).toBe(true)
    unmount()

    localStorage.clear()
    vi.resetModules()
    const mod = await import('./LiveTestnetCheck')
    useLiveTestnetCheck = mod.useLiveTestnetCheck
    LiveTestnetCheckButton = mod.LiveTestnetCheckButton
    LiveTestnetCheckPanel = mod.LiveTestnetCheckPanel

    mocks.runLiveTestnetCheck.mockRejectedValueOnce(
      Object.assign(new Error('Transaction timed out on-chain.'), {
        txHash: sampleHash,
        explorerUrl: sampleResult.explorerUrl,
      }),
    )

    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Run fresh Testnet check' }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(screen.getByRole('alert').textContent).toContain('Transaction timed out on-chain.')
    expect(screen.getByRole('link', { name: 'View on Stellar Expert' }).getAttribute('href')).toBe(
      sampleResult.explorerUrl,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss live check error' }))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
