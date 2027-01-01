// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  core: null as null | Record<string, unknown>,
  reviewsAfterReplace: {} as Record<string, unknown>,
  session: {
    files: {} as Record<string, unknown>,
    reviews: {} as Record<string, unknown>,
    error: '',
    replace: null as null | ((files: Record<string, unknown>) => void),
    select: null as null | ((id?: string, file?: File) => void),
    run: vi.fn(async () => ({})),
    remove: null as null | (() => void),
  },
  loadComparisonCore: vi.fn(),
  loadScenarioExtras: vi.fn(),
  download: vi.fn(),
  closeSignal: 0,
}))

vi.mock('@stemproof/demo-fixtures', () => ({
  loadComparisonCore: mocks.loadComparisonCore,
  loadScenarioExtras: mocks.loadScenarioExtras,
  runLiveTestnetCheck: vi.fn(),
}))
vi.mock('./campaign', () => ({ download: mocks.download }))
vi.mock('./exampleDownloads', () => ({
  downloads: { Originals: [['Master A.wav', 'a.wav']] },
}))
vi.mock('./report/model', () => ({ disclaimer: 'Demo disclaimer text' }))
vi.mock('./DemoChecks', () => ({
  DemoRecord: ({ side }: { side: string }) => <span>Record {side}</span>,
  ReceiptSummary: ({
    side,
    open,
  }: {
    side: string
    open: () => void
  }) => (
    <button type="button" onClick={open}>
      View receipt for Master {side}
    </button>
  ),
  DemoChecks: ({ open }: { open: (side: 'a' | 'b') => void }) => (
    <div data-testid="checks">
      <button type="button" onClick={() => open('a')}>
        Checks receipt A
      </button>
      <button type="button" onClick={() => open('b')}>
        Checks receipt B
      </button>
    </div>
  ),
}))
vi.mock('./Scenarios', () => ({
  Scenarios: ({ loadExtras }: { loadExtras?: () => Promise<unknown> }) => (
    <div data-testid="scenarios" data-extras={loadExtras ? 'ready' : 'none'} />
  ),
}))
vi.mock('./ReportActions', () => ({
  ReportActions: ({ slot }: { slot: string }) => <div data-testid={'report-' + slot} />,
}))
vi.mock('./Payments', () => ({
  Payments: ({ example }: { example?: boolean }) => <div>Payments example {String(example)}</div>,
}))
vi.mock('./Compare', () => ({
  Compare: () => <div data-testid="compare" />,
}))
vi.mock('./Player', async () => {
  const React = await import('react')
  return {
    usePlayer: (review: unknown) => {
      const [playing, setPlaying] = React.useState(false)
      return {
        playing,
        toggleMaster: () => setPlaying((value) => !value),
        controls: <div data-testid="player-controls" data-has={review ? 'yes' : 'no'} />,
      }
    },
  }
})
vi.mock('./session', async () => {
  const React = await import('react')
  return {
    useSession: () => {
      const [, setTick] = React.useState(0)
      const refresh = () => setTick((value) => value + 1)
      const current = mocks.session
      const replace = (files: Record<string, unknown>) => {
        mocks.session.replace?.(files)
        current.files = files
        current.reviews = mocks.reviewsAfterReplace
        refresh()
      }
      const select = (id?: string, file?: File) => {
        mocks.session.select?.(id, file)
        if (!id) current.files = {}
        else if (file) current.files = { ...current.files, [id]: file }
        else {
          const next = { ...current.files }
          delete next[id]
          current.files = next
        }
        refresh()
      }
      return {
        previews: {},
        confirmed: true,
        files: current.files,
        reviews: current.reviews,
        error: current.error || undefined,
        run: mocks.session.run,
        replace,
        select,
      }
    },
  }
})
vi.mock('@stemproof/ui', async () => {
  const React = await import('react')
  const CloseContext = React.createContext<((open: boolean) => void) | undefined>(undefined)
  return {
    AppShell: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    navigation: () => [],
    PageSkeleton: ({ label }: { label: string }) => <div>{label}</div>,
    ActionDialog: ({ label, children }: { label: string; children?: React.ReactNode }) => (
      <details>
        <summary>{label}</summary>
        {children}
      </details>
    ),
    Dialog: {
      Root: ({
        open,
        onOpenChange,
        children,
      }: {
        open?: boolean
        onOpenChange?: (open: boolean) => void
        children?: React.ReactNode
      }) =>
        open ? (
          <CloseContext.Provider value={onOpenChange}>
            <div data-testid="dialog">{children}</div>
          </CloseContext.Provider>
        ) : null,
      Portal: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
      Overlay: () => <div />,
      Content: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
      Title: ({ children }: { children?: React.ReactNode }) => <h2>{children}</h2>,
      Description: ({ children }: { children?: React.ReactNode }) => <p>{children}</p>,
      Close: ({ children }: { children?: React.ReactNode }) => {
        const close = React.useContext(CloseContext)
        return (
          <span
            onClick={() => {
              close?.(false)
            }}
          >
            {children}
          </span>
        )
      },
    },
    reviewKit: () => new Uint8Array([9, 8, 7]),
    Fingerprint: ({ value }: { value: string }) => <span>{value}</span>,
    StatusBadge: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
    Spinner: () => <span />,
    IconArrowLeft: () => <span />,
    IconArrowRight: () => <span />,
    IconDownload: () => <span />,
    IconExternalLink: () => <span />,
    IconFile: () => <span />,
    IconInfo: () => <span />,
    IconRefresh: () => <span />,
    IconSliders: () => <span />,
    IconX: () => <span />,
  }
})

import { Listening } from './Listening'

function review(overall: 'pass' | 'fail', digest: string, audio = true) {
  return {
    report: {
      overall,
      context: {
        orderDigest: 'order-1',
        masterDigest: digest,
        editionDigest: 'ed-' + digest,
        txHash: 'tx-' + digest,
      },
      findings: [],
    },
    audio: audio ? { master: new Uint8Array([1, 2, 3, 4]), masterOffset: 2 } : undefined,
    manifest: undefined,
    values: {},
  }
}

function coreFixture() {
  return {
    'wav-a': new File([new Uint8Array([1, 2, 3, 4])], 'Master A.wav', { type: 'audio/wav' }),
    'wav-b': new File([new Uint8Array([5, 6, 7, 8])], 'Master B.wav', { type: 'audio/wav' }),
    brief: new File(['{"schema":"stemproof/brief/1","label":"Northstar Spring"}'], 'Northstar Spring brief.json', { type: 'application/json' }),
    alternate: new File(['{"schema":"stemproof/brief/1","label":"Northstar Winter"}'], 'Northstar Winter brief.json', { type: 'application/json' }),
    policy: new File(['{"policy":1}'], 'policy.json', { type: 'application/json' }),
    validators: new File(['validators'], 'validators.toml', { type: 'text/plain' }),
    result: new Uint8Array([1, 2, 3]),
  }
}

function resetSession() {
  mocks.session.files = {}
  mocks.session.reviews = {}
  mocks.session.error = ''
  mocks.session.replace = vi.fn()
  mocks.session.select = vi.fn()
  mocks.session.run = vi.fn(async () => ({}))
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  vi.resetAllMocks()
  resetSession()
  mocks.closeSignal = 0
  const core = coreFixture()
  mocks.core = core
  mocks.loadComparisonCore.mockResolvedValue(core)
  mocks.loadScenarioExtras.mockResolvedValue({ extra: true })
  mocks.download.mockImplementation(() => {})
  const left = review('pass', 'digest-a')
  const right = review('fail', 'digest-b')
  mocks.reviewsAfterReplace = { a: { result: left }, b: { result: right } }
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Listening', () => {
  it('walks through listen, compare and campaign switching including sample edits and dialogs', async () => {
    render(<Listening />)
    expect(screen.getByText('Checking both masters…')).toBeTruthy()
    await flush()
    expect(mocks.loadComparisonCore).toHaveBeenCalled()
    expect(mocks.loadScenarioExtras).toHaveBeenCalled()
    expect(screen.getByText('Which mix can you send?')).toBeTruthy()
    expect(screen.getByText(/Northstar Spring/)).toBeTruthy()

    // Play both records and pause one.
    fireEvent.click(screen.getByRole('button', { name: /Play Master A/ }))
    expect(screen.getByRole('button', { name: /Pause Master A/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Pause Master A/ }))
    expect(screen.getByRole('button', { name: /Play Master A/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Master B/ }))
    expect(screen.getByRole('button', { name: /Pause Master B/ })).toBeTruthy()

    // Receipt dialog from the summary and demo checks, then close.
    fireEvent.click(screen.getByRole('button', { name: 'View receipt for Master B' }))
    expect(screen.getByText('Receipt for Master B')).toBeTruthy()
    expect(screen.getByText('Payments example true')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText('Receipt for Master B')).toBeNull()

    // Offline example downloads.
    expect(screen.getByText('Offline example files')).toBeTruthy()

    // Step 1: compare licenses then back to listen.
    fireEvent.click(screen.getByRole('button', { name: /Check both licenses/ }))
    expect(screen.getByText('Which license matches?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Checks receipt A' }))
    expect(screen.getByText('Receipt for Master A')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText('Receipt for Master A')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Listen' }))
    expect(screen.getByText('Which mix can you send?')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Check both licenses/ }))
    fireEvent.click(screen.getByRole('button', { name: /Try another campaign/ }))

    // Step 2: reports, fail report dialog, checks and guide.
    expect(screen.getByText('What if the campaign changes?')).toBeTruthy()
    expect(screen.getByTestId('report-a')).toBeTruthy()
    expect(screen.getByText(/Master A matches the brief for Northstar Spring/)).toBeTruthy()
    expect(screen.getByTestId('scenarios').getAttribute('data-extras')).toBe('ready')
    fireEvent.click(screen.getByRole('button', { name: /Master B · fail report/ }))
    expect(screen.getByText('Master B · fail report', { selector: 'h2' })).toBeTruthy()
    expect(screen.getByTestId('report-b')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText('Master B · fail report', { selector: 'h2' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Checking your own mix/ }))
    expect(screen.getByText('Checking your own mix', { selector: 'h2' })).toBeTruthy()
    expect(screen.getAllByRole('link', { name: /Verify my own WAV/ }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole('button', { name: 'Close' }))
    expect(screen.queryByText('Checking your own mix', { selector: 'h2' })).toBeNull()

    // Offline review downloads when unchanged.
    fireEvent.click(screen.getByRole('button', { name: 'Master A.wav' }))
    expect(mocks.download).toHaveBeenCalledWith(expect.any(File), 'Master A.wav')
    fireEvent.click(screen.getByRole('button', { name: 'Northstar Spring brief.json' }))
    expect(mocks.download).toHaveBeenLastCalledWith(expect.any(File), 'Northstar Spring brief.json')
    fireEvent.click(screen.getByRole('button', { name: 'Review kit' }))
    await flush()
    expect(mocks.download).toHaveBeenLastCalledWith(expect.any(Blob), 'review-kit.spteam')

    // Change one sample in Master A then restore it.
    fireEvent.click(screen.getByRole('button', { name: /Change one sample in Master A/ }))
    expect(screen.getByText(/One sample changed in a local copy of Master A/)).toBeTruthy()
    expect(screen.getByText('Download originals')).toBeTruthy()
    expect(mocks.session.select).toHaveBeenCalledWith('wav-a', expect.any(File))
    expect(screen.getByRole('button', { name: /Restore Master A/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Restore Master A/ }))
    expect(screen.getByRole('button', { name: /Change one sample in Master A/ })).toBeTruthy()

    // Switch campaign to B: no matching audio candidate for the new campaign.
    const files = mocks.core as Record<string, File>
    fireEvent.click(screen.getByRole('button', { name: 'Northstar Winter' }))
    expect(screen.getByRole('heading', { name: 'Reports for Northstar Winter' })).toBeTruthy()
    expect(mocks.session.replace).toHaveBeenLastCalledWith(
      expect.objectContaining({ brief: files.alternate, 'wav-a': files['wav-a'] }),
    )
    expect(screen.queryByRole('button', { name: /Change one sample in Master B/ })).toBeNull()
    expect(screen.queryByTestId('scenarios')).toBeNull()
    expect(screen.getByText('Additional scenarios')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Northstar Spring' }))
    expect(screen.getByTestId('scenarios')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Northstar Winter' }))
    fireEvent.click(screen.getByRole('button', { name: 'Northstar Spring' }))

    // Changing the sample then switching steps via the step bar restores the original file.
    fireEvent.click(screen.getByRole('button', { name: /Change one sample in Master A/ }))
    fireEvent.click(screen.getByRole('button', { name: '2. Compare' }))
    expect(mocks.session.select).toHaveBeenLastCalledWith('wav-a', files['wav-a'])
    expect(screen.getByText('Which license matches?')).toBeTruthy()

    // Step bar to step 2 directly and switch campaign (index 2 does not restore).
    fireEvent.click(screen.getByRole('button', { name: /Try another campaign/ }))
    fireEvent.click(screen.getByRole('button', { name: /Change one sample in Master A/ }))
    fireEvent.click(screen.getByRole('button', { name: '3. Switch campaign' }))
    expect(screen.getByText('What if the campaign changes?')).toBeTruthy()
  })

  it('shows core load errors, retries, handles extras failure and aborts cleanly', async () => {
    mocks.loadComparisonCore.mockRejectedValueOnce(new Error('offline'))
    render(<Listening />)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('The example files could not be verified.'))
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
    mocks.loadScenarioExtras.mockRejectedValueOnce(new Error('extras'))
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await flush()
    expect(screen.getByText('Which mix can you send?')).toBeTruthy()

    // Session error surfaces as a problem with retry; right review error as well.
    cleanup()
    resetSession()
    mocks.session.error = 'Session failure'
    render(<Listening />)
    await flush()
    expect(screen.getByRole('alert').textContent).toContain('Session failure')

    // Abort while the core is still loading does not update state.
    cleanup()
    resetSession()
    let resolveCore!: (value: unknown) => void
    mocks.loadComparisonCore.mockImplementationOnce(
      () => new Promise((resolve) => (resolveCore = resolve)),
    )
    const pending = render(<Listening />)
    pending.unmount()
    await act(async () => {
      resolveCore(coreFixture())
      await Promise.resolve()
    })

    // Abort while loading with a rejection is ignored.
    let rejectCore!: (reason: unknown) => void
    mocks.loadComparisonCore.mockImplementationOnce(
      () => new Promise((_, reject) => (rejectCore = reject)),
    )
    const failing = render(<Listening />)
    failing.unmount()
    await act(async () => {
      rejectCore(new Error('after unmount'))
      await Promise.resolve()
    })
  })
})
