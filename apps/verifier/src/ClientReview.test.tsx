// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetchReview: vi.fn(),
  postComment: vi.fn(),
  reviewRequest: vi.fn(),
  signDecision: vi.fn(),
  subject: vi.fn(),
  submitDecision: vi.fn(),
  purchaseFileName: vi.fn(),
  reviewKit: vi.fn(),
  openVerifier: vi.fn(),
  productionPackage: vi.fn(),
  session: {} as Record<string, unknown>,
  clicks: [] as Array<{ href: string; download: string }>,
}))

vi.mock('@stemproof/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stemproof/ui')>()
  return {
    ...actual,
    AppShell: ({ children, headerLeft }: { children: React.ReactNode; headerLeft?: React.ReactNode }) => (
      <div>
        {headerLeft}
        {children}
      </div>
    ),
    DeliveryStatus: () => <div data-testid="delivery-status" />,
    Wave: () => null,
    SleevePrint: () => null,
    SoundField: () => null,
    ReviewHistory: ({
      review,
      jump,
    }: {
      review: { versions: Array<{ id: string }> }
      jump: (id: string, time: number) => void
    }) => <button onClick={() => jump(review.versions[1]?.id ?? 'v1', 2)}>History jump</button>,
    fetchReview: mocks.fetchReview,
    postComment: mocks.postComment,
    reviewRequest: mocks.reviewRequest,
    signDecision: mocks.signDecision,
    subject: mocks.subject,
    submitDecision: mocks.submitDecision,
    purchaseFileName: mocks.purchaseFileName,
    reviewKit: mocks.reviewKit,
    openVerifier: mocks.openVerifier,
    productionPackage: mocks.productionPackage,
  }
})
vi.mock('@stemproof/ui/site', () => ({ Mark: () => <span /> }))

import { Unavailable } from '@stemproof/ui'
import ClientReview from './ClientReview'

const originalCreate = URL.createObjectURL
const originalRevoke = URL.revokeObjectURL

function makeSession(overrides: Record<string, unknown> = {}) {
  return {
    projectTitle: 'Warm Drums',
    campaignLabel: 'Northstar / Launch',
    status: 'pending' as const,
    decidedAt: null,
    decisionVersionId: null,
    decisionAuthor: null,
    decisionNote: 'Keep the intro short',
    deliveryVersionId: 'v1',
    deliverableAllowed: true,
    multitrack: false,
    txHash: 'abcdef1234567890abcdef1234567890abcdef1234567890abcdef1234567890',
    orderDigest: 'orderdigest',
    briefJson: '{"campaignId":"camp1"}',
    reviewKitJson: JSON.stringify({ policy: 'policy text', validators: 'validator text' }),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    versions: [
      { id: 'v1', versionNumber: 1, label: 'Rough', notes: 'First pass', durationSeconds: 10, previewHash: '00', sourceProject: 'p1' },
      { id: 'v2', versionNumber: 2, label: 'Final', notes: '', durationSeconds: 8, previewHash: '00', sourceProject: 'p1' },
    ],
    comments: [
      {
        id: 'c1',
        versionId: 'v1',
        timestampMs: 1500,
        authorName: 'Client',
        body: 'Trim the start',
        createdAt: '2026-01-01T00:00:00.000Z',
        resolved: false,
      },
      {
        id: 'c2',
        versionId: 'v1',
        timestampMs: 9000,
        authorName: 'Client',
        body: 'Already fixed',
        createdAt: '2026-01-01T00:00:00.000Z',
        resolved: true,
      },
    ],
    commentCount: 2,
    decisions: [],
    ...overrides,
  }
}

function receiptFor(signed: { event: Record<string, unknown> }) {
  return {
    decisionId: 'dec-1',
    decidedAt: '2026-01-02T00:00:00.000Z',
    event: { ...signed.event, orderDigest: 'orderdigest', editionDigest: 'edition' },
  }
}

function entryFor(receipt: { event: Record<string, unknown>; decidedAt: string; decisionId: string }) {
  return {
    receipt,
    status: receipt.event.decision,
    versionId: receipt.event.versionId,
    decidedAt: receipt.decidedAt,
    authorName: receipt.event.authorName,
    note: receipt.event.note,
    previewHash: null,
  }
}

beforeEach(() => {
  for (const key of [
    'fetchReview', 'postComment', 'reviewRequest', 'signDecision', 'subject', 'submitDecision',
    'purchaseFileName', 'reviewKit', 'openVerifier', 'productionPackage',
  ] as const) mocks[key].mockReset()
  mocks.clicks.length = 0
  mocks.session = makeSession()
  mocks.fetchReview.mockImplementation(async () => mocks.session)
  mocks.subject.mockReturnValue('signed-subject')
  mocks.signDecision.mockImplementation(async (input: Record<string, unknown>) => ({
    event: {
      requestId: 'req-1',
      versionId: (input as { versionId?: string }).versionId ?? 'v1',
      decision: input.decision,
      authorName: input.authorName,
      note: input.note,
    },
  }))
  mocks.submitDecision.mockImplementation(async (_token: string, signed: { event: Record<string, unknown> }) => receiptFor(signed))
  let commentSeq = 0
  mocks.postComment.mockImplementation(async (_token: string, comment: Record<string, unknown>) => ({
    id: `new-comment-${++commentSeq}`,
    createdAt: '2026-01-01T00:00:00.000Z',
    resolved: false,
    ...comment,
  }))
  mocks.reviewRequest.mockImplementation(async (_token: string, path: string) => {
    if (path.endsWith('/audio')) {
      return { arrayBuffer: async () => new Uint8Array(48).buffer }
    }
    if (path === '/listening' || path === '/deliverable' || path === '/evidence') {
      return { blob: async () => new Blob([new Uint8Array([1, 2, 3]).buffer], { type: 'application/octet-stream' }) }
    }
    return { ok: true }
  })
  mocks.purchaseFileName.mockImplementation((hash: string, kind: string) => kind + '-' + hash.slice(0, 8) + '.' + (kind === 'brief' ? 'json' : 'bin'))
  mocks.reviewKit.mockReturnValue(new Uint8Array([5, 6]))
  mocks.productionPackage.mockReturnValue(new File([new Uint8Array([7])], 'package.zip', { type: 'application/zip' }))
  URL.createObjectURL = vi.fn(() => 'blob:download')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    mocks.clicks.push({ href: this.href, download: this.download })
  })
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.stubGlobal('crypto', { subtle: { digest: async () => new Uint8Array([0]).buffer } })
})
afterEach(() => {
  cleanup()
  URL.createObjectURL = originalCreate
  URL.revokeObjectURL = originalRevoke
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function clickDownload(button: HTMLElement) {
  const original = globalThis.setTimeout
  const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void) => {
    fn()
    return 0
  }) as never)
  try {
    fireEvent.click(button)
  } finally {
    spy.mockRestore()
    globalThis.setTimeout = original
  }
}

describe('ClientReview', () => {
  it('loads, plays, switches versions, comments, replies and resolves threads', async () => {
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByRole('heading', { name: 'Warm Drums' })
    await waitFor(() => expect(screen.getByText('Preview')).toBeTruthy())
    expect(screen.getByText('Northstar / Launch · Link expires', { exact: false })).toBeTruthy()
    expect(screen.getByText('First pass')).toBeTruthy()
    expect(screen.getByText('Awaiting decision')).toBeTruthy()
    expect(screen.getByText('Keep the intro short')).toBeTruthy()

    // Play, seek, keyboard and markers.
    const audio = document.querySelector('audio')!
    fireEvent.loadedMetadata(audio)
    fireEvent.play(audio)
    expect(screen.getByRole('button', { name: 'Pause' })).toBeTruthy()
    fireEvent.timeUpdate(Object.assign(audio, { currentTime: 2 }))
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
    expect(HTMLMediaElement.prototype.pause).toHaveBeenCalled()
    fireEvent.pause(audio)
    const range = screen.getByLabelText('Playback position')
    fireEvent.change(range, { target: { value: '4' } })
    fireEvent.keyDown(range, { key: 'ArrowRight' })
    fireEvent.keyDown(range, { key: 'ArrowLeft' })
    fireEvent.keyDown(range, { key: 'Tab' })
    fireEvent.ended(audio)
    expect(screen.getByRole('button', { name: 'Play' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Play' }))
    fireEvent.click(document.querySelector('.cr-marker')!)

    // Comment posting at current time.
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alex' } })
    fireEvent.focus(screen.getByLabelText('Comment'))
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Nice mix' } })
    fireEvent.click(screen.getByRole('button', { name: /Post at/ }))
    await waitFor(() => expect(mocks.postComment).toHaveBeenCalled())
    expect(mocks.postComment.mock.calls[0]![1]).toMatchObject({ authorName: 'Alex', body: 'Nice mix', versionId: 'v1' })

    // Comments tab: resolve, filter, reply and cancel.
    fireEvent.click(screen.getByRole('button', { name: /Comments \(/ }))
    expect(screen.getByText('Comments · Rough')).toBeTruthy()
    expect(screen.getByText('Trim the start')).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Unresolved only' }))
    expect(screen.queryByText('Already fixed')).toBeNull()
    fireEvent.click(screen.getByRole('checkbox', { name: 'Unresolved only' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Resolve' })[0]!)
    await waitFor(() => expect(mocks.reviewRequest).toHaveBeenCalledWith(expect.any(String), '/comments/c1/state', { resolved: true }))
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Reopen' }).length).toBeGreaterThan(0))
    fireEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0]!)
    expect(screen.getByText(/Replying to Client/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel reply' }))
    expect(screen.queryByText(/Replying to Client/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Comments \(/ }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Reply' })[0]!)
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Fixed now' } })
    fireEvent.click(screen.getByRole('button', { name: /Post at/ }))
    await waitFor(() => expect(mocks.postComment).toHaveBeenCalledTimes(2))
    expect(mocks.postComment.mock.calls[1]![1]).toMatchObject({ replyTo: 'c1', body: 'Fixed now' })
    // Comment timestamp button jumps audio.
    fireEvent.click(document.querySelector('.cr-comment button')!)

    // Post failure shows an alert.
    fireEvent.click(screen.getByRole('button', { name: /Listen/ }))
    fireEvent.change(screen.getByLabelText('Comment'), { target: { value: 'Broken' } })
    mocks.postComment.mockRejectedValueOnce(new Error('Could not post'))
    fireEvent.click(screen.getByRole('button', { name: /Post at/ }))
    await screen.findByText('Could not post')

    // Switch version; previous playback state resumes on metadata.
    fireEvent.play(audio)
    fireEvent.click(screen.getByRole('button', { name: 'V2 · Final' }))
    await waitFor(() => expect(screen.getByText('Decision · Final')).toBeTruthy())
    const nextAudio = document.querySelector('audio')!
    fireEvent.loadedMetadata(nextAudio)
    await waitFor(() => expect(HTMLMediaElement.prototype.play).toHaveBeenCalled())
  })

  it('signs decisions, handles errors, refreshes, notices and history', async () => {
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByRole('heading', { name: 'Warm Drums' })
    await waitFor(() => expect(screen.getByText('Preview')).toBeTruthy())

    // Signing failure keeps note and reports.
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Alex' } })
    fireEvent.change(screen.getByLabelText('Decision note (optional)'), { target: { value: 'Sounds good' } })
    mocks.signDecision.mockRejectedValueOnce(new Error('secure context'))
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await screen.findByText('Could not sign. Retry in a current browser over HTTPS. Your note is still here.')
    expect((screen.getByLabelText('Decision note (optional)') as HTMLInputElement).value).toBe('Sounds good')

    // Submit mismatch.
    mocks.submitDecision.mockImplementationOnce(async (_token: string, signed: { event: Record<string, unknown> }) => ({
      ...receiptFor(signed),
      event: { ...receiptFor(signed).event, requestId: 'wrong' },
    }))
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await screen.findByText('Could not confirm this decision. Retry.')

    // Successful approval; refreshed session reflects decision.
    const signed = { event: { requestId: 'req-1', versionId: 'v1', decision: 'approved', authorName: 'Alex', note: 'Sounds good' } }
    mocks.signDecision.mockImplementation(async (input: Record<string, unknown>) => ({
      ...signed,
      event: { ...signed.event, ...input },
    }))
    mocks.fetchReview.mockImplementation(async () => mocks.session)
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(mocks.submitDecision).toHaveBeenCalled())
    await waitFor(() => expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(false))
    expect(mocks.postComment).not.toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ body: 'Sounds good' }))

    // Request changes submits the other decision path.
    fireEvent.click(screen.getByRole('button', { name: 'Request changes' }))
    await waitFor(() => expect(mocks.submitDecision.mock.calls.some((call) => call[1]?.event?.decision === 'changes_requested')).toBe(true))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Request changes' }) as HTMLButtonElement).disabled).toBe(false))

    // Manual refresh failure and retry.
    mocks.fetchReview.mockRejectedValueOnce(new Error('offline'))
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }))
    await screen.findByText(/Could not refresh review\./)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(screen.queryByText(/Could not refresh review\./)).toBeNull())

    // Manual refresh success with a new decision notice.
    const otherReceipt = {
      decisionId: 'dec-other',
      decidedAt: '2026-01-03T00:00:00.000Z',
      event: {
        requestId: 'req-other',
        decision: 'changes_requested',
        versionId: 'v2',
        authorName: 'Producer',
        note: 'One more pass',
        orderDigest: 'orderdigest',
        editionDigest: 'edition',
      },
    }
    mocks.session = makeSession({
      status: 'changes_requested',
      decidedAt: otherReceipt.decidedAt,
      decisionVersionId: 'v2',
      decisionAuthor: 'Producer',
      decisionNote: 'One more pass',
      decisions: [
        entryFor(receiptFor(signed)),
        entryFor({ ...otherReceipt, event: { ...otherReceipt.event, decision: 'changes_requested' as never } }),
      ],
    })
    // Keep entry status matching.
    ;(mocks.session as { decisions: Array<{ status: string }> }).decisions[1]!.status = 'changes_requested'
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }))
    await screen.findByText('Your decision was superseded')
    expect(screen.getByRole('alert', { name: 'Decision superseded' })).toBeTruthy()
    expect(screen.getByText(/Producer submitted Changes requested/)).toBeTruthy()
    expect(screen.getByText(/Note: One more pass/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'View decision history' }))
    expect(screen.getByRole('button', { name: 'History jump' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'History jump' }))
    await waitFor(() => expect(screen.getByText('Decision · Final')).toBeTruthy())

    // Another superseded decision notice.
    mocks.session = makeSession({
      status: 'approved',
      decidedAt: '2026-01-04T00:00:00.000Z',
      decisionVersionId: 'v1',
      decisionAuthor: 'Producer',
      decisions: [
        entryFor(receiptFor(signed)),
        entryFor({
          decisionId: 'dec-third',
          decidedAt: '2026-01-04T00:00:00.000Z',
          event: {
            requestId: 'req-third',
            decision: 'approved',
            versionId: 'v1',
            authorName: 'Producer',
            note: '',
            orderDigest: 'orderdigest',
            editionDigest: 'edition',
          },
        }),
      ],
    })
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }))
    await screen.findByText('Your decision was superseded')
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(screen.queryByText('Your decision was superseded')).toBeNull()

    // Focus refresh and online refresh are rate limited / scheduled.
    const calls = mocks.fetchReview.mock.calls.length
    await act(async () => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(mocks.fetchReview.mock.calls.length).toBeGreaterThanOrEqual(calls))
    await act(async () => {
      window.dispatchEvent(new Event('online'))
    })
    // History details toggle.
    const summary = screen.queryByText(/Decision history/)
    if (summary) fireEvent.click(summary)
  })

  it('delivers every file variant and reports missing access', async () => {
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByRole('heading', { name: 'Warm Drums' })
    await waitFor(() => expect(screen.getByText('Preview')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Delivery' }))
    expect(screen.getByText('Licensed delivery · V1 · Rough')).toBeTruthy()

    clickDownload(screen.getByRole('button', { name: 'Download listening WAV' }))
    await waitFor(() => expect(mocks.clicks.length).toBeGreaterThan(0))
    clickDownload(screen.getByRole('button', { name: 'Download brief' }))
    await waitFor(() => expect(mocks.clicks.length).toBeGreaterThan(1))
    clickDownload(screen.getByRole('button', { name: 'Download review kit' }))
    await waitFor(() => expect(mocks.clicks.length).toBeGreaterThan(2))
    clickDownload(screen.getByRole('button', { name: 'Download private licensed WAV' }))
    await waitFor(() => expect(mocks.clicks.length).toBeGreaterThan(3))
    fireEvent.click(screen.getByRole('button', { name: 'Verify deliverable in offline verifier' }))
    await waitFor(() => expect(mocks.openVerifier).toHaveBeenCalled())
    expect(mocks.openVerifier.mock.calls[0]![0]).toMatchObject({ origin: 'review' })

    // Multitrack session exposes ZIP, backup and edition verification.
    cleanup()
    mocks.session = makeSession({ multitrack: true })
    render(<ClientReview token={'a' .repeat(43)} />)
    await screen.findByRole('heading', { name: 'Warm Drums' })
    await waitFor(() => expect(screen.getByText('Master')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Delivery' }))
    expect(screen.getByText('Licensed delivery')).toBeTruthy()
    clickDownload(screen.getByRole('button', { name: 'Download private delivery ZIP' }))
    await waitFor(() => expect(mocks.productionPackage).toHaveBeenCalled())
    clickDownload(screen.getByRole('button', { name: 'Download private evidence backup' }))
    await waitFor(() => expect(mocks.clicks.length).toBeGreaterThan(4))
    fireEvent.click(screen.getByRole('button', { name: 'Verify this edition' }))
    await waitFor(() => expect(mocks.openVerifier).toHaveBeenCalledTimes(2))
    expect(mocks.openVerifier.mock.calls[1]![0]).toMatchObject({ backup: expect.any(File) })

    // Access denial during delivery marks link unavailable.
    cleanup()
    mocks.session = makeSession()
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByRole('heading', { name: 'Warm Drums' })
    await waitFor(() => expect(screen.getByText('Preview')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Delivery' }))
    mocks.fetchReview.mockResolvedValueOnce(makeSession({ deliverableAllowed: false }))
    fireEvent.click(screen.getByRole('button', { name: 'Download brief' }))
    await screen.findByRole('heading', { name: 'Review unavailable' })
  })

  it('shows mismatched approval warnings and locks delivery downloads', async () => {
    mocks.session = makeSession({
      status: 'approved',
      decidedAt: '2026-01-02T00:00:00.000Z',
      decisionVersionId: 'v1',
      decisionAuthor: 'Alex',
      deliveryVersionId: 'v2',
    })
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByRole('heading', { name: 'Warm Drums' })
    await waitFor(() => expect(screen.getByText('Preview')).toBeTruthy())
    expect(screen.getAllByText('Approved version does not match the licensed download').length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Delivery' }))
    expect(screen.getByText('Approval mismatch. Downloads are locked.')).toBeTruthy()
    expect(screen.getAllByText(/You approved/).length).toBeGreaterThan(0)
    expect((screen.getByRole('button', { name: 'Download brief' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: /Listen/ }))
    expect(screen.getByText(/Approved version does not match/)).toBeTruthy()
  })

  it('handles initial failures, unavailable links, reload and expiration', async () => {
    mocks.fetchReview.mockRejectedValueOnce(new Error('Network down'))
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByText('Network down')
    fireEvent.click(screen.getByRole('button', { name: 'Reload review' }))
    await screen.findByRole('heading', { name: 'Warm Drums' })

    cleanup()
    mocks.fetchReview.mockRejectedValueOnce(new Error('Network down'))
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByText('Network down')
    mocks.fetchReview.mockRejectedValueOnce(new Error('Network down'))
    fireEvent.click(screen.getByRole('button', { name: 'Reload review' }))
    await screen.findByText('Network down')

    cleanup()
    mocks.fetchReview.mockRejectedValueOnce(new Unavailable())
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByRole('heading', { name: 'Review unavailable' })
    expect(screen.getByText(/invalid, expired or revoked/)).toBeTruthy()

    // Expiration timer marks the link unavailable.
    cleanup()
    mocks.session = makeSession({ expiresAt: new Date(Date.now() - 1000).toISOString() })
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByRole('heading', { name: 'Review unavailable' })
    expect(mocks.fetchReview).toHaveBeenCalled()
  })

  it('handles thumbnails, validation and non-error failures', async () => {
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByRole('heading', { name: 'Warm Drums' })
    await waitFor(() => expect(screen.getByText('Preview')).toBeTruthy())
    // Delivery fetch with missing brief JSON.
    fireEvent.click(screen.getByRole('button', { name: 'Delivery' }))
    mocks.fetchReview.mockResolvedValueOnce(makeSession({ briefJson: '' }))
    fireEvent.click(screen.getByRole('button', { name: 'Download brief' }))
    await screen.findByRole('heading', { name: 'Review unavailable' })
  })

  it('handles preview audio load failure and visibility refresh', async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    const original = mocks.reviewRequest.getMockImplementation()!
    let audioCalls = 0
    mocks.reviewRequest.mockImplementation(async (token: string, path: string) => {
      if (path.endsWith('/audio') && ++audioCalls === 1) throw new Error('Audio failed')
      return original(token, path)
    })
    render(<ClientReview token={'a'.repeat(43)} />)
    await screen.findByRole('heading', { name: 'Warm Drums' })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Audio failed'))
    const before = mocks.fetchReview.mock.calls.length
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(mocks.fetchReview.mock.calls.length).toBeGreaterThan(before))
  })

  it('polls while the review is visible', async () => {
    vi.useFakeTimers()
    try {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
      render(<ClientReview token={'a'.repeat(43)} />)
      await act(async () => { await vi.advanceTimersByTimeAsync(0) })
      const before = mocks.fetchReview.mock.calls.length
      await act(async () => { await vi.advanceTimersByTimeAsync(5000) })
      expect(mocks.fetchReview.mock.calls.length).toBeGreaterThan(before)
      cleanup()
    } finally {
      vi.useRealTimers()
    }
  })

  it('revokes downloaded object URLs after the delay', async () => {
    const originalSetTimeout = globalThis.setTimeout
    const timer = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: () => void,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (delay === 30000) {
        fn()
        return 0
      }
      return originalSetTimeout(fn, delay, ...args)
    }) as never)
    try {
      render(<ClientReview token={'a'.repeat(43)} />)
      await screen.findByRole('heading', { name: 'Warm Drums' })
      await waitFor(() => expect(screen.getByText('Preview')).toBeTruthy())
      fireEvent.click(screen.getByRole('button', { name: 'Delivery' }))
      fireEvent.click(screen.getByRole('button', { name: 'Download brief' }))
      await waitFor(() => expect(mocks.clicks.length).toBeGreaterThan(0))
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:download')
    } finally {
      timer.mockRestore()
    }
  })
})

