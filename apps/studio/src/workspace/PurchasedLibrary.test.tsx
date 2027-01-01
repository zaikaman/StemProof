// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  orders: [] as Array<Record<string, unknown>>,
  failQuery: false,
  unsubscribe: vi.fn(),
  setPickerOpen: vi.fn(),
}))

vi.mock('dexie', () => ({
  liveQuery: () => ({
    subscribe: ({ next, error }: { next: (rows: unknown[]) => void; error: () => void }) => {
      if (mocks.failQuery) error()
      else next(mocks.orders)
      return { unsubscribe: mocks.unsubscribe }
    },
  }),
}))
vi.mock('../catalog/arrangement', () => ({ history: vi.fn(async () => mocks.orders) }))
vi.mock('../catalog/MixLicense', () => ({
  Orders: ({
    orders,
    renew,
    check,
  }: {
    orders: Array<{ txHash: string }>
    renew: (row: unknown) => void
    check: (row: unknown) => void
  }) => (
    <div>
      {orders.map((row) => (
        <button key={row.txHash} onClick={() => renew(row)}>
          Renew {row.txHash}
        </button>
      ))}
      <button onClick={() => check(orders[0])}>Check {orders[0]?.txHash}</button>
    </div>
  ),
}))
vi.mock('../wallet/WalletContext', () => ({
  useWallet: () => ({ setPickerOpen: mocks.setPickerOpen }),
  RecoveryGuide: () => <div>RecoveryGuide</div>,
}))
vi.mock('@stemproof/ui', () => ({
  IconWallet: () => null,
  Pagination: () => null,
  rootHref: (hash: string) => hash,
  SoundField: () => null,
  StudioHeading: ({ title, actions, children }: { title: string; actions?: React.ReactNode; children?: React.ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {actions}
      {children}
    </div>
  ),
  usePagination: (rows: unknown[]) => ({
    page: 1,
    pageSize: 8,
    totalItems: rows.length,
    items: rows,
    setPage: vi.fn(),
    setPageSize: vi.fn(),
  }),
}))

import PurchasedLibrary from './PurchasedLibrary'

const row = (txHash: string, state: string, proof?: Uint8Array) => ({
  txHash,
  account: 'wallet',
  state,
  proof,
  brief: { label: 'Campaign ' + txHash },
  titles: ['Drums'],
  artists: ['Mira'],
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.failQuery = false
  mocks.orders = [
    row('licensed1', 'settled', new Uint8Array([1])),
    row('processing1', 'settled'),
    row('failed1', 'failed'),
  ]
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('PurchasedLibrary', () => {
  it('filters groups, searches, clears and opens order actions', async () => {
    render(<PurchasedLibrary backups={false} account="wallet" />)
    await waitFor(() => expect(screen.getByText('Renew licensed1')).toBeTruthy())
    expect(screen.getByText('Licensed (1)')).toBeTruthy()
    fireEvent.click(screen.getByText('Processing (1)'))
    expect(screen.getByText('Check processing1')).toBeTruthy()
    fireEvent.click(screen.getByText('All (3)'))
    expect(screen.getByText('Check licensed1')).toBeTruthy()

    fireEvent.change(screen.getByLabelText('Search licenses'), { target: { value: 'zzz' } })
    expect(screen.getByText('No orders match your search.')).toBeTruthy()
    fireEvent.click(screen.getByText('Clear search'))
    expect((screen.getByLabelText('Search licenses') as HTMLInputElement).value).toBe('')

    fireEvent.click(screen.getByText('Renew licensed1'))
    expect(location.hash).toBe('#studio?orders=licensed1&renew=1')
    fireEvent.click(screen.getByText('Check licensed1'))
    expect(location.hash).toBe('#studio?orders=licensed1&open=1')
  })

  it('shows query errors, backup picker and guest wallet actions', async () => {
    mocks.failQuery = true
    const { rerender } = render(<PurchasedLibrary backups={false} account="wallet" />)
    await waitFor(() => expect(screen.getByText('Could not open Studio orders.')).toBeTruthy())
    expect(mocks.unsubscribe).not.toHaveBeenCalled()

    rerender(<PurchasedLibrary backups account={undefined} />)
    fireEvent.click(screen.getByText('Connect paying wallet'))
    expect(mocks.setPickerOpen).toHaveBeenCalledWith(true)

    mocks.failQuery = false
    mocks.orders = []
    rerender(<PurchasedLibrary backups={false} account={undefined} />)
    await waitFor(() => expect(screen.getByText('Choose wallet')).toBeTruthy())
    fireEvent.click(screen.getByText('Choose wallet'))
    expect(mocks.setPickerOpen).toHaveBeenCalledTimes(2)
  })
})
