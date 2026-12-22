// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  evidencePdf: vi.fn(),
  reviewRequest: vi.fn(),
}))

vi.mock('./evidencePdf', () => ({ evidencePdf: mocks.evidencePdf }))
vi.mock('./clientReviews', () => ({
  reviewStatus: {
    pending: 'Awaiting decision',
    approved: 'Approved',
    changes_requested: 'Changes requested',
  },
  reviewRequest: mocks.reviewRequest,
}))
vi.mock('./Pagination', () => ({
  usePagination: (entries: unknown[]) => ({
    items: entries,
    page: 1,
    pageSize: 10,
    totalItems: entries.length,
    setPage: vi.fn(),
  }),
  Pagination: () => <div data-testid="pagination" />,
}))

import { ExportPair, ReviewHistory, saveEvidence } from './Evidence'

let createdBlobs: Blob[] = []
let downloads: Array<{ name: string; href: string }> = []

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  createdBlobs = []
  downloads = []
  vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    createdBlobs.push(blob as Blob)
    return 'blob:evidence'
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloads.push({ name: this.download, href: this.href })
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('Evidence', () => {
  it('saveEvidence downloads the blob and revokes the URL later', () => {
    saveEvidence('file.json', '{"a":1}', 'application/json')
    expect(downloads).toEqual([{ name: 'file.json', href: 'blob:evidence' }])
    expect(createdBlobs[0]!.type).toBe('application/json')
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()
    act(() => {
      vi.advanceTimersByTime(30000)
    })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:evidence')
  })

  it('ExportPair saves JSON and PDF, disables while preparing and reports PDF errors', async () => {
    render(<ExportPair name="decision-1" value={{ decision: 'approved' }} title="Review decision" lines={['line one']} />)
    fireEvent.click(screen.getByRole('button', { name: 'Save JSON' }))
    expect(downloads[downloads.length - 1]!.name).toBe('decision-1.json')
    expect(createdBlobs[0]!.type).toBe('application/json')

    let resolvePdf!: (value: Uint8Array) => void
    mocks.evidencePdf.mockImplementationOnce(
      () => new Promise<Uint8Array>((resolve) => (resolvePdf = resolve)),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save PDF' }))
    const busy = screen.getByRole('button', { name: 'Preparing PDF' }) as HTMLButtonElement
    expect(busy.disabled).toBe(true)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.evidencePdf).toHaveBeenCalledWith('Review decision', 'decision-1', ['line one'])
    await act(async () => {
      resolvePdf(new Uint8Array([1, 2, 3]))
      await Promise.resolve()
    })
    expect(downloads[downloads.length - 1]!.name).toBe('decision-1.pdf')
    expect(createdBlobs[createdBlobs.length - 1]!.type).toBe('application/pdf')
    expect(screen.getByRole('button', { name: 'Save PDF' })).toBeTruthy()

    mocks.evidencePdf.mockRejectedValueOnce(new Error('pdf failed'))
    fireEvent.click(screen.getByRole('button', { name: 'Save PDF' }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toBe('Could not create PDF. Save JSON or retry.')
    expect((screen.getByRole('button', { name: 'Save PDF' }) as HTMLButtonElement).disabled).toBe(false)

    // Unmounting before the PDF completes suppresses the download.
    cleanup()
    const second = render(
      <ExportPair name="decision-2" value={{}} title="Review" lines={[]} />,
    )
    let resolveSecond!: (value: Uint8Array) => void
    mocks.evidencePdf.mockImplementationOnce(
      () => new Promise<Uint8Array>((resolve) => (resolveSecond = resolve)),
    )
    fireEvent.click(second.getByRole('button', { name: 'Save PDF' }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(resolveSecond).toBeTypeOf('function')
    second.unmount()
    const before = downloads.length
    await act(async () => {
      resolveSecond(new Uint8Array([4]))
      await Promise.resolve()
    })
    expect(downloads.length).toBe(before)
  })

  it('ReviewHistory renders versions, decisions and comments and handles preview requests', async () => {
    const receipt = {
      decisionId: 'decision-1',
      keyId: 'key-1',
      event: { requestId: 'req-1', authorName: 'Alex', note: 'ok', decision: 'approved', extra: null },
    }
    const feedback = {
      projectTitle: 'Track',
      campaignLabel: 'Campaign',
      expiresAt: '2030-01-01',
      status: 'approved' as const,
      previewAllowed: true,
      versions: [
        { id: 'v1', label: 'First', notes: '', durationSeconds: 10, versionNumber: 1 },
        { id: 'v2', label: 'Second', notes: 'Producer note', durationSeconds: 12, versionNumber: 2 },
      ],
      decisions: [
        {
          status: 'changes_requested' as const,
          versionId: 'v1',
          decidedAt: '2026-01-01T10:00:00Z',
          authorName: 'Alex',
          note: 'tweak',
          previewHash: null,
        },
        {
          status: 'approved' as const,
          versionId: 'v2',
          decidedAt: '2026-01-02T10:00:00Z',
          authorName: 'Alex',
          note: 'ship it',
          previewHash: null,
          receipt,
        },
      ],
      comments: [
        {
          id: 'c1',
          versionId: 'v2',
          timestampMs: 12500,
          authorName: 'Sam',
          body: 'Nice',
          createdAt: '2026-01-02T11:00:00Z',
          replyTo: 'c1',
          resolved: true,
        },
      ],
    } as never
    const jump = vi.fn()
    render(<ReviewHistory review={feedback} token="token-value" jump={jump} />)
    expect(screen.getByText(/Current decision · Approved · Names are self-reported/)).toBeTruthy()
    expect(screen.getByText(/V1 · First · 10\.0 s/)).toBeTruthy()
    expect(screen.getByText(/V2 · Second · 12\.0 s/)).toBeTruthy()
    expect(screen.getByText(/Previous length · 10\.0 s/)).toBeTruthy()
    expect(screen.getByText(/Producer note · Producer note/)).toBeTruthy()
    expect(screen.getByText(/Unsigned history/)).toBeTruthy()
    expect(screen.getByText(/Reply · Sam · Nice · Resolved/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Go to 12.5 s' }))
    expect(jump).toHaveBeenCalledWith('v2', 12.5)

    // Save approved preview success and failure.
    mocks.reviewRequest.mockResolvedValueOnce({ blob: async () => new Blob(['wav'], { type: 'audio/wav' }) })
    fireEvent.click(screen.getByRole('button', { name: 'Save approved preview' }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(mocks.reviewRequest).toHaveBeenCalledWith('token-value', '/previews/req-1')
    expect(downloads[downloads.length - 1]!.name).toBe('decision-decision-1.wav')
    expect(createdBlobs[createdBlobs.length - 1]!.type).toBe('audio/wav')

    mocks.reviewRequest.mockRejectedValueOnce(new Error('expired'))
    fireEvent.click(screen.getByRole('button', { name: 'Save approved preview' }))
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toBe(
      'Preview unavailable. Reload the review or save just the receipt.',
    )
  })

  it('ReviewHistory hides the preview button without token or preview permission', () => {
    const receipt = {
      decisionId: 'decision-1',
      keyId: 'key-1',
      event: { requestId: 'req-1' },
    }
    const feedback = {
      projectTitle: 'Track',
      campaignLabel: 'Campaign',
      expiresAt: '2030-01-01',
      status: 'approved',
      previewAllowed: false,
      versions: [{ id: 'v1', label: 'One', notes: '', durationSeconds: 5, versionNumber: 1 }],
      decisions: [
        {
          status: 'approved',
          versionId: 'v1',
          decidedAt: '2026-01-02T10:00:00Z',
          authorName: 'Alex',
          note: '',
          previewHash: null,
          receipt,
        },
      ],
      comments: [],
    } as never
    render(<ReviewHistory review={feedback} />)
    expect(screen.queryByRole('button', { name: 'Save approved preview' })).toBeNull()
    expect(screen.getByText(/Current decision · Approved/)).toBeTruthy()
    expect(screen.queryAllByRole('button', { name: /Go to/ })).toHaveLength(0)
  })
})
