// @vitest-environment happy-dom
import type { ReactNode } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

const controls = vi.hoisted(() => ({
  wallet: { account: 'GPAYER' } as { account: string } | undefined,
  listProducerReviews: vi.fn(),
  latestDecision: vi.fn(() => 'Approved'),
}))

vi.mock('../wallet/WalletContext', () => ({ useOptionalWallet: () => controls.wallet }))
vi.mock('./api', () => ({ listProducerReviews: controls.listProducerReviews }))
vi.mock('./latestDecision', () => ({ latestDecision: controls.latestDecision }))
vi.mock('@stemproof/ui', () => ({
  IconRefresh: () => <span data-testid="refresh-icon" />,
  Spinner: () => <span data-testid="spinner" />,
  StatusBadge: ({ tone, children }: { tone: string; children: ReactNode }) => (
    <span data-testid="decision-badge" data-tone={tone}>
      {children}
    </span>
  ),
  ProductionSummary: ({ data }: { data: Record<string, unknown> }) => (
    <details data-testid="summary-accordion">
      <summary>Production summary and offline checklist</summary>
      <pre data-testid="summary">{JSON.stringify(data)}</pre>
    </details>
  ),
}))

import { OrderSummary } from './OrderSummary'

afterEach(() => {
  cleanup()
  controls.wallet = { account: 'GPAYER' }
  vi.clearAllMocks()
})

const baseOrder = {
  purchase: {
    payer: 'GPAYER',
    orderId: 'order-1',
    items: [
      { validFrom: '1', validUntil: '2', useCode: 1, grantedFlags: 3, payee: 'GPAYEE', price: '100' },
      { validFrom: '1', validUntil: '2', useCode: 1, grantedFlags: 3, payee: 'GPAYER', price: '0' },
      { validFrom: '1', validUntil: '2', useCode: 1, grantedFlags: 3, payee: 'GPAYEE', price: '200' },
    ],
  },
  privateTerms: [
    { flags: 3, agreement: 'first' },
    { flags: 3, agreement: 'second' },
    { flags: 2, agreement: 'third' },
  ],
}

const savedEntry = {
  ids: ['s1', 's2', 's3'],
  state: 'settled',
  account: 'GPAYER',
  txHash: 'a'.repeat(64),
  digest: 'digest',
  editionDigest: 'edition-1',
  masterDigest: 'master-1',
  ledger: 42,
  brief: { campaignId: 'campaign' },
  titles: ['Title 1', '', ''],
  artists: ['Artist 1', 'Artist 2', ''],
  order: baseOrder,
}

test('shows loading, approved, unknown and failure feedback outside the collapsed summary', async () => {
  let resolveReviews!: (value: unknown[]) => void
  controls.listProducerReviews.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveReviews = resolve
      }),
  )
  controls.latestDecision.mockReturnValueOnce(
    'Latest recorded decision for the delivery preview. Approved on 2026-01-02T00:00:00Z. Check delivery access separately.',
  )
  const { container } = render(<OrderSummary entry={savedEntry as never} />)
  const accordion = screen.getByTestId('summary-accordion') as HTMLDetailsElement
  expect(accordion.open).toBe(false)
  const button = screen.getByRole('button', { name: 'Check latest decision' })
  fireEvent.click(button)
  expect((screen.getByRole('button', { name: 'Checking…' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByTestId('spinner')).toBeDefined()
  expect(screen.getByRole('status').textContent).toBe('Checking latest decision…')

  await act(async () => {
    resolveReviews([{ id: 'review' }])
  })
  await waitFor(() => expect(screen.getByTestId('decision-badge').textContent).toBe('Approved'))
  expect(accordion.open).toBe(false)
  expect(screen.getByTestId('decision-badge').getAttribute('data-tone')).toBe('pass')
  expect(screen.getByRole('status').textContent).toContain('Approved on 2026-01-02T00:00:00Z')
  expect(screen.getByTestId('summary').textContent).toContain('Approved')
  expect(controls.latestDecision).toHaveBeenCalledWith([{ id: 'review' }], 'edition-1', savedEntry.txHash, 'digest')

  // Failure replaces any prior approval with a visible alert and clears summary approval.
  controls.listProducerReviews.mockRejectedValueOnce(Error('offline.'))
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('offline. Delivery approval remains unknown.'))
  expect(screen.getByTestId('decision-badge').textContent).toBe('Check failed')
  expect(screen.getByTestId('decision-badge').getAttribute('data-tone')).toBe('fail')
  expect(screen.getByTestId('summary').textContent).not.toContain('Approved')
  expect(container.querySelector('.sp-order-summary')).not.toBeNull()

  // Non-Error rejections fall back to a clear message.
  controls.listProducerReviews.mockRejectedValueOnce('network down')
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toBe(
      'Could not reach the review service. Delivery approval remains unknown.',
    ),
  )
  expect(screen.getByTestId('summary').textContent).toContain('Saved purchase')
})

test('classifies changes requested, different preview and unknown decisions visibly', async () => {
  render(<OrderSummary entry={savedEntry as never} />)

  controls.listProducerReviews.mockResolvedValueOnce([{ id: 'r1' }])
  controls.latestDecision.mockReturnValueOnce(
    'Latest recorded decision for the delivery preview. Changes requested on 2026-01-03T00:00:00Z. Check delivery access separately.',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  await waitFor(() => expect(screen.getByTestId('decision-badge').textContent).toBe('Changes requested'))
  expect(screen.getByTestId('decision-badge').getAttribute('data-tone')).toBe('warn')
  expect(screen.getByRole('status').textContent).toContain('Changes requested on 2026-01-03T00:00:00Z')

  controls.listProducerReviews.mockResolvedValueOnce([{ id: 'r2' }])
  controls.latestDecision.mockReturnValueOnce(
    'Latest decision concerns a different preview. Approved on 2026-01-04T00:00:00Z. Delivery approval unknown.',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  await waitFor(() => expect(screen.getByTestId('decision-badge').textContent).toBe('Different preview'))
  expect(screen.getByTestId('decision-badge').getAttribute('data-tone')).toBe('unknown')
  expect(screen.getByRole('status').textContent).toContain('different preview')

  controls.listProducerReviews.mockResolvedValueOnce([])
  controls.latestDecision.mockReturnValueOnce('Unknown')
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  await waitFor(() => expect(screen.getByTestId('decision-badge').textContent).toBe('Unknown'))
  expect(screen.getByTestId('decision-badge').getAttribute('data-tone')).toBe('unknown')
  expect(screen.getByRole('status').textContent).toBe(
    'No verified delivery decision found. Delivery approval remains unknown.',
  )
  expect(screen.getByTestId('summary').textContent).not.toContain('approval')
})

test('ignores stale decision responses when switching editions or failing after switch', async () => {
  let resolveFirst!: (value: unknown[]) => void
  controls.listProducerReviews.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveFirst = resolve
      }),
  )
  const { rerender } = render(<OrderSummary entry={savedEntry as never} />)
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  expect(screen.getByRole('status').textContent).toBe('Checking latest decision…')

  rerender(<OrderSummary entry={{ ...savedEntry, editionDigest: 'edition-2' } as never} />)
  expect(screen.queryByRole('status')).toBeNull()
  expect(screen.queryByTestId('decision-badge')).toBeNull()

  await act(async () => {
    resolveFirst([{ id: 'stale' }])
  })
  expect(screen.queryByTestId('decision-badge')).toBeNull()
  expect(screen.getByRole('button', { name: 'Check latest decision' })).toBeDefined()

  let rejectSecond!: (reason: unknown) => void
  controls.listProducerReviews.mockImplementationOnce(
    () =>
      new Promise((_, reject) => {
        rejectSecond = reject
      }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  rerender(<OrderSummary entry={{ ...savedEntry, editionDigest: 'edition-3' } as never} />)
  await act(async () => {
    rejectSecond(Error('late failure'))
  })
  expect(screen.queryByRole('alert')).toBeNull()
})

test('omits summaries for unsettled, wrong-wallet or mismatched-payer orders', () => {
  const { container, rerender } = render(<OrderSummary entry={{ ...savedEntry, state: 'pending' } as never} />)
  expect(container.innerHTML).toBe('')
  controls.wallet = { account: 'GOTHER' }
  rerender(<OrderSummary entry={savedEntry as never} />)
  expect(container.innerHTML).toBe('')
  controls.wallet = { account: 'GPAYER' }
  rerender(<OrderSummary entry={{ ...savedEntry, account: 'GOTHER' } as never} />)
  expect(container.innerHTML).toBe('')
  rerender(<OrderSummary entry={{ ...savedEntry, order: { ...baseOrder, purchase: { ...baseOrder.purchase, payer: 'GOTHER' } } } as never} />)
  expect(container.innerHTML).toBe('')
  controls.wallet = undefined
  rerender(<OrderSummary entry={savedEntry as never} />)
  expect(container.innerHTML).toBe('')
})

test('renders journal entries without an edition digest or proof', () => {
  controls.wallet = { account: 'GPAYER' }
  const journal = {
    account: 'GPAYER',
    txHash: 'b'.repeat(64),
    digest: 'journal-digest',
    brief: { campaignId: 'campaign' },
    attempt: { stage: 'confirmed', ledger: 7 },
    order: baseOrder,
    stems: [{ title: 'Stem', artistName: 'Artist' }, { title: 'Second', artistName: 'Artist' }, { title: 'Third', artistName: 'Artist' }],
  }
  const { container } = render(<OrderSummary entry={journal as never} />)
  expect(container.textContent).toContain('Saved purchase')
  expect(screen.queryByRole('button', { name: 'Check latest decision' })).toBeNull()
  const summary = JSON.parse(screen.getByTestId('summary').textContent!) as {
    credits: Array<{ credit: string }>
    producer: { payments: unknown[]; agreements: string[] }
  }
  expect(summary.credits[0]!.credit).toBe('Stem / Artist')
  expect(summary.producer.payments).toHaveLength(2)
  expect(summary.producer.agreements).toEqual([])

  const withAgreements = render(
    <OrderSummary
      entry={
        {
          ...journal,
          order: {
            ...baseOrder,
            privateTerms: [
              { flags: 3, agreement: 'first' },
              { flags: 7, agreement: 'second' },
            ],
          },
        } as never
      }
    />,
  )
  const agreed = JSON.parse(within(withAgreements.container).getByTestId('summary').textContent!) as {
    producer: { agreements: string[] }
  }
  expect(agreed.producer.agreements).toEqual(['first', 'second'])

  const unconfirmed = render(<OrderSummary entry={{ ...journal, attempt: { stage: 'pending' } } as never} />)
  expect(unconfirmed.container.innerHTML).toBe('')
})
