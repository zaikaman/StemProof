// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  original: vi.fn(),
  isVerified: vi.fn(() => true),
}))

vi.mock('@stemproof/ui', () => ({
  ActionDialog: ({ label, children }: { label: string; children?: React.ReactNode }) => (
    <div>
      <span>{label}</span>
      {children}
    </div>
  ),
  IconDownload: () => <span />,
  Spinner: () => <span />,
}))
vi.mock('./report/originals', () => ({
  original: mocks.original,
  isVerified: mocks.isVerified,
}))
vi.mock('./Payments', () => ({ stems: ['Drums', 'Bass', 'Keys'] }))

import { ReportActions } from './ReportActions'

let downloads: string[] = []
beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  downloads = []
  mocks.original.mockReturnValue({ name: 'drums.txt', bytes: 'agreement text' })
  mocks.isVerified.mockReturnValue(true)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:report')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push(this.download)
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

const review = {
  report: { overall: 'pass', findings: [], context: {} },
  manifest: {
    privateTerms: [
      { flags: 3, agreement: 'Terms A' },
      { flags: 3, agreement: 'Terms B' },
      { flags: 3, agreement: 'Terms C' },
    ],
  },
} as never

describe('ReportActions', () => {
  it('downloads JSON, original agreements and revokes object URLs', () => {
    const run = { current: 0 }
    render(<ReportActions review={review} slot="a" run={run} example={false} inputSummary="summary" />)
    fireEvent.click(screen.getByTestId('json-a'))
    expect(downloads).toEqual(['review-a-pass.json'])
    expect(screen.getByText('Save agreements')).toBeTruthy()
    const originals = screen.getAllByTestId(/original-a-/)
    expect(originals).toHaveLength(3)
    fireEvent.click(originals[0]!)
    expect(mocks.original).toHaveBeenCalledWith(0, 'Terms A', true)
    expect(downloads[downloads.length - 1]).toBe('drums.txt')
    act(() => {
      vi.advanceTimersByTime(30_000)
    })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:report')
  })
})
