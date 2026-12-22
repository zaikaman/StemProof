// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'

const controls = vi.hoisted(() => ({
  download: vi.fn(),
  historyRender: vi.fn(),
}))

vi.mock('../catalog/api', () => ({
  download: controls.download,
  enc: (value: unknown) => new TextEncoder().encode(JSON.stringify(value)),
}))
vi.mock('@stemproof/ui', () => ({
  ReviewHistory: ({ jump }: { jump?: (version: number, time: number) => void }) => {
    controls.historyRender(jump)
    return <div data-testid="history" />
  },
}))

import { Activity } from './Activity'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  localStorage.clear()
})

const review = {
  id: 'review-1',
  projectTitle: 'Mix',
  campaignLabel: 'Campaign',
  versions: [{ id: 'v1' }],
  decisions: [{ decidedAt: '2026-01-02T00:00:00Z', decision: 'approved' }],
  comments: [{ createdAt: '2026-01-01T00:00:00Z', body: 'note' }],
} as unknown as Parameters<typeof Activity>[0]['review']

test('shows unread activity, marks it read on open, exports JSON and forwards jumps', () => {
  localStorage.setItem('stemproof-review-read-review-1', String(Date.parse('2026-01-02T00:00:00Z')))
  const jump = vi.fn()
  const { container } = render(<Activity review={review} jump={jump} />)
  expect(screen.getByText(/2 entries/)).toBeDefined()
  const details = container.querySelector('details')!
  details.open = true
  fireEvent(details, new Event('toggle'))
  expect(screen.getByTestId('history')).toBeDefined()
  const onJump = controls.historyRender.mock.calls.at(-1)![0] as ((version: number, time: number) => void) | undefined
  onJump?.(1, 5)
  expect(jump).toHaveBeenCalledWith(5)
  expect(localStorage.getItem('stemproof-review-read-review-1')).toBe(String(Date.parse('2026-01-02T00:00:00Z')))

  fireEvent.click(screen.getByRole('button', { name: 'Export review summary' }))
  expect(controls.download).toHaveBeenCalledOnce()
  expect(controls.download.mock.calls[0]![0]).toBe('feedback-review-1.json')
  const decoded = JSON.parse(new TextDecoder().decode(controls.download.mock.calls[0]![1] as Uint8Array))
  expect(decoded).toMatchObject({ project: 'Mix', campaign: 'Campaign', identity: 'Self-reported' })

  // Closing details does not rewrite the revision marker.
  details.open = false
  fireEvent(details, new Event('toggle'))
  expect(screen.queryByTestId('history')).toBeNull()
})

test('shows unread counts, hidden empty reviews and handles storage failures', () => {
  localStorage.setItem('stemproof-review-read-review-1', '0')
  const getItem = vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => {
    throw Error('blocked')
  })
  const { rerender, container } = render(<Activity review={review} />)
  getItem.mockRestore()
  expect(screen.getByText(/2 unread/)).toBeDefined()
  const details = container.querySelector('details')!
  const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw Error('full')
  })
  details.open = true
  fireEvent(details, new Event('toggle'))
  expect(details.textContent).toContain('2 entries')
  setItem.mockRestore()

  const empty = render(<Activity review={{ ...review, decisions: [], comments: [] } as never} />)
  expect(empty.container.innerHTML).toBe('')
  rerender(<Activity review={review} />)
})
