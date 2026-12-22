// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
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
  ProductionSummary: ({ data }: { data: Record<string, unknown> }) => (
    <pre data-testid="summary">{JSON.stringify(data)}</pre>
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

test('renders settled order summaries and checks latest decisions when available', async () => {
  controls.listProducerReviews.mockResolvedValueOnce([{ id: 'review' }])
  const { container } = render(<OrderSummary entry={savedEntry as never} />)
  expect(screen.getByRole('button', { name: 'Check latest decision' })).toBeDefined()
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  await waitFor(() => expect(screen.getByTestId('summary').textContent).toContain('Approved'))
  expect(controls.latestDecision).toHaveBeenCalledWith([{ id: 'review' }], 'edition-1', savedEntry.txHash, 'digest')

  controls.listProducerReviews.mockRejectedValueOnce(Error('offline'))
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  await waitFor(() => expect(screen.getByTestId('summary').textContent).not.toContain('Approved'))
  expect(container.querySelector('.sp-order-summary')).not.toBeNull()

  // A failed check with another decision id covers the Unknown branch.
  controls.listProducerReviews.mockRejectedValueOnce(Error('offline'))
  fireEvent.click(screen.getByRole('button', { name: 'Check latest decision' }))
  await waitFor(() => expect(screen.getByTestId('summary').textContent).toContain('Saved purchase'))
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
