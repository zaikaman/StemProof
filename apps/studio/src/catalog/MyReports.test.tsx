// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

const controls = vi.hoisted(() => ({
  wallet: { account: 'GREPORTER' } as { account: string } | undefined,
  authorize: vi.fn(),
  request: vi.fn(),
}))

vi.mock('../wallet/WalletContext', () => ({ useWallet: () => ({ wallet: controls.wallet }) }))
vi.mock('./api', () => ({
  authorize: controls.authorize,
  enc: (value: unknown) => new TextEncoder().encode(JSON.stringify(value)),
  hex: (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''),
  request: controls.request,
}))

import { MyReports } from './MyReports'

afterEach(() => {
  cleanup()
  controls.wallet = { account: 'GREPORTER' }
  vi.clearAllMocks()
})

test('loads own reports, opens the private queue and closes a report with signed proof', async () => {
  controls.authorize.mockResolvedValue({ nonceId: 'n', signature: 's' })
  const rows = [
    { id: 'case-1', stem_id: 's1', title: 'First', submitted_at: 'now', reviewed_at: 'then', resolution: 'No action' },
    { id: 'case-2', stem_id: 's2', title: 'Second', submitted_at: 'now' },
  ]
  controls.request.mockResolvedValueOnce({ operator: true, reports: rows })
  const { container } = render(<MyReports multi />)
  fireEvent.click(screen.getByRole('button', { name: 'Load my reports with wallet' }))
  await waitFor(() => expect(screen.getByText(/My submissions/)).toBeDefined())
  expect(screen.getByText(/Reviewed/)).toBeDefined()
  expect(screen.getByText(/No action/)).toBeDefined()
  expect(controls.request.mock.calls[0]![0]).toBe('reports')
  expect(controls.request.mock.calls[0]![3]).toBe('/api/v3/')

  const queueRows = [
    { id: 'case-2', stem_id: 's2', title: 'Second', submitted_at: 'now', reporter_wallet: 'GW', statement: 'Claim' },
  ]
  controls.request.mockResolvedValueOnce(queueRows)
  fireEvent.click(screen.getByRole('button', { name: 'Review private queue' }))
  await waitFor(() => expect(screen.getByText(/Private queue/)).toBeDefined())
  expect(screen.getByText(/GW · Claim/)).toBeDefined()

  controls.request.mockResolvedValueOnce({ ok: true })
  const internal = container.querySelector('input[name="internal"]') as HTMLInputElement
  const resolution = container.querySelector('input[name="resolution"]') as HTMLInputElement
  internal.value = ' checked '
  resolution.value = ' resolved '
  const checkbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement
  checkbox.checked = true
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() => expect(controls.request.mock.calls.at(-1)![0]).toBe('reports/case-2/close'))
  expect(JSON.parse(new TextDecoder().decode(controls.request.mock.calls.at(-1)![1] as Uint8Array))).toMatchObject({
    wallet: 'GREPORTER',
    internal: 'checked',
    resolution: 'resolved',
  })
  await waitFor(() => expect(screen.queryByText(/Claim/)).toBeNull())
})

test('hides without a wallet and reports request failures', async () => {
  controls.wallet = undefined
  const hidden = render(<MyReports multi={false} />)
  expect(hidden.container.innerHTML).toBe('')
  controls.wallet = { account: 'GREPORTER' }
  controls.authorize.mockRejectedValueOnce(Error('denied'))
  const { container } = render(<MyReports multi={false} />)
  fireEvent.click(screen.getByRole('button', { name: 'Load my reports with wallet' }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Could not update reports'))
  expect(container.querySelector('summary')?.textContent).toBe('My reports')
})
