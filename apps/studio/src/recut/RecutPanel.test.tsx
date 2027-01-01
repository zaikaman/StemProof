// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TESTNET_IDENTITY } from '../../../../packages/stellar/src/identity'

const mocks = vi.hoisted(() => ({
  workers: [] as Array<{
    onmessage: ((event: { data: { id: number; result: unknown } }) => void) | null
    onerror: (() => void) | null
    posted: Array<{ id: number; request: Record<string, unknown>; wasmModule?: unknown }>
    terminated: boolean
    postMessage: (message: { id: number; request: Record<string, unknown>; wasmModule?: unknown }) => void
    terminate: () => void
  }>,
  loadWasmModule: vi.fn(async () => ({ module: true })),
  downloadBytes: vi.fn(),
  readReviewKit: vi.fn(),
  takeEditorFiles: vi.fn(),
  selectionChange: null as null | ((frame: number) => void),
}))

vi.mock('@stemproof/wasm-source', () => ({ loadWasmModule: mocks.loadWasmModule }))
vi.mock('../export/download', () => ({ downloadBytes: mocks.downloadBytes }))
vi.mock('./cut', () => ({ SIX_SECONDS: 288000 }))
vi.mock('./Selection', () => ({
  Selection: (props: { change: (frame: number) => void }) => {
    mocks.selectionChange = props.change
    return (
      <div data-testid="selection">
        <button type="button" onClick={() => props.change(48000)}>
          Pick valid
        </button>
        <button type="button" onClick={() => props.change(-5)}>
          Pick invalid
        </button>
        <button type="button" onClick={() => props.change(1.5)}>
          Pick fractional
        </button>
      </div>
    )
  },
}))
vi.mock('./worker?worker&inline', () => ({
  default: class {
    onmessage: ((event: { data: { id: number; result: unknown } }) => void) | null = null
    onerror: (() => void) | null = null
    posted: Array<{ id: number; request: Record<string, unknown>; wasmModule?: unknown }> = []
    terminated = false
    constructor() {
      mocks.workers.push(this as never)
    }
    postMessage(message: { id: number; request: Record<string, unknown>; wasmModule?: unknown }) {
      this.posted.push(message)
    }
    terminate() {
      this.terminated = true
    }
  },
}))
vi.mock('@stemproof/ui', () => ({
  readReviewKit: mocks.readReviewKit,
  takeEditorFiles: mocks.takeEditorFiles,
  formatUtcSeconds: (seconds: number) => 'date-' + seconds,
  testnetTxUrl: (tx: string) => 'https://testnet/' + tx,
  STUDIO: { studio: '' },
  Dialog: {
    Root: ({ open, children }: { open?: boolean; children?: React.ReactNode }) => (open ? <div>{children}</div> : null),
    Portal: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Overlay: () => <div />,
    Content: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Title: ({ children }: { children?: React.ReactNode }) => <h2>{children}</h2>,
    Description: ({ children }: { children?: React.ReactNode }) => <p>{children}</p>,
    Close: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  },
  StudioHeading: ({ title, actions, children }: { title: string; actions?: React.ReactNode; children?: React.ReactNode }) => (
    <header>
      <h1>{title}</h1>
      {actions}
      {children}
    </header>
  ),
  Fingerprint: ({ label, value }: { label: string; value: string }) => (
    <span>
      {label}: {value}
    </span>
  ),
  LoadingNote: ({ label }: { label: string }) => <p role="status">{label}</p>,
  rootHref: (hash: string) => hash,
  Spinner: () => <span data-testid="spinner" />,
  StatusBadge: ({ children }: { children?: React.ReactNode }) => <span>{children}</span>,
  IconArrowRight: () => <span />,
  IconDownload: () => <span />,
  IconExternalLink: () => <span />,
  IconFile: () => <span />,
  IconInfo: () => <span />,
  IconX: () => <span />,
  MessageCopy: () => <span />,
}))

import { RecutPanel } from './RecutPanel'

function file(name: string, content = 'data') {
  return new File([content], name, { type: 'application/octet-stream' })
}

function context() {
  return {
    editionDigest: 'ed-digest',
    txHash: 'tx-hash',
    campaignId: 'campaign-id',
    recipientId: 'recipient-id',
    useAt: 1700000000,
    policyDate: 1690000000,
    purchasedAt: 1680000000,
    ledger: 42,
  }
}

function opened(overrides: Record<string, unknown> = {}) {
  return {
    action: 'opened',
    context: context(),
    pcm: new Uint8Array([1, 2, 3, 4]),
    recipe: {
      masterFrames: 480000,
      tracks: [{ inFrame: 0, outFrame: 48000, startFrame: 0, gainQ16: 65536, mute: false }],
    },
    epoch: TESTNET_IDENTITY.epoch,
    editor: 'GEDITOR',
    blocked: '',
    ...overrides,
  }
}

function preview(overrides: Record<string, unknown> = {}) {
  return {
    action: 'preview',
    digest: 'recut-digest',
    recipe: {
      masterFrames: 288000,
      tracks: [{ inFrame: 0, outFrame: 48000, startFrame: 0, gainQ16: 65536, mute: false }],
    },
    pcm: new Uint8Array([5, 6, 7, 8]),
    clipped: 0,
    signals: ['ok'],
    ...overrides,
  }
}

function saved() {
  return {
    action: 'saved',
    outputs: {
      private: new Uint8Array([1]),
      listening: new Uint8Array([2]),
      backup: new Uint8Array([3]),
    },
  }
}

function worker() {
  return mocks.workers[mocks.workers.length - 1]!
}
function lastPost() {
  return worker().posted[worker().posted.length - 1]!
}
function respond(result: unknown) {
  const message = lastPost()
  act(() => {
    worker().onmessage?.({ data: { id: message.id, result } })
  })
}

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}
async function tick(ms = 80) {
  await act(async () => {
    vi.advanceTimersByTime(ms)
    await Promise.resolve()
    await Promise.resolve()
  })
}

function fillFiles(container: HTMLElement, overrides: Partial<Record<'wav' | 'brief' | 'policy' | 'validators' | 'backup', File>> = {}) {
  const files = {
    wav: file('track.wav'),
    brief: file('brief.json'),
    policy: file('policy.json'),
    validators: file('validators.toml'),
    ...overrides,
  }
  for (const [key, name] of [
    ['wav', 'Production WAV'],
    ['brief', 'Client brief'],
    ['policy', 'Trust policy'],
    ['validators', 'Validators'],
  ] as const) {
    const input = container.querySelector(`input[aria-label="${name}"]`) as HTMLInputElement
    fireEvent.change(input, { target: { files: [files[key]] } })
  }
  return files
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers()
  mocks.workers.length = 0
  mocks.loadWasmModule.mockResolvedValue({ module: true })
  mocks.takeEditorFiles.mockReturnValue(undefined)
  mocks.readReviewKit.mockResolvedValue({})
  mocks.downloadBytes.mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('RecutPanel', () => {
  it('picks files, opens a verified master, previews, signs and downloads the recut', async () => {
    const signWithWallet = vi.fn()
    const { container } = render(<RecutPanel active signWithWallet={signWithWallet} />)
    expect((screen.getByRole('button', { name: 'Verify original' }) as HTMLButtonElement).disabled).toBe(true)

    // Browse files, remove optional backup, then reload WAV to clear it again.
    const initial = fillFiles(container)
    const backup = file('backup.stpf')
    const backupInput = container.querySelector('input[aria-label="Private evidence backup"]') as HTMLInputElement
    fireEvent.change(backupInput, { target: { files: [backup] } })
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    fireEvent.change(backupInput, { target: { files: [backup] } })
    const wavInput = container.querySelector('input[aria-label="Production WAV"]') as HTMLInputElement
    fireEvent.change(wavInput, { target: { files: [file('track-2.wav')] } })
    expect(screen.getByText('track-2.wav')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
    // Selecting no file deletes an existing entry.
    fireEvent.change(wavInput, { target: { files: [] } })
    expect((screen.getByRole('button', { name: 'Verify original' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(wavInput, { target: { files: [initial.wav] } })

    // Review kit replaces brief, policy and validators; a valid kit succeeds and a bad kit shows an error.
    const kitInput = container.querySelector('input[aria-label="Review kit"]') as HTMLInputElement
    mocks.readReviewKit.mockResolvedValueOnce({
      brief: file('kit-brief.json'),
      policy: file('kit-policy.json'),
      validators: file('kit-validators.toml'),
    })
    await act(async () => {
      fireEvent.change(kitInput, { target: { files: [file('kit.spteam')] } })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByText('kit-brief.json')).toBeTruthy()
    mocks.readReviewKit.mockRejectedValueOnce(new Error('bad kit'))
    await act(async () => {
      fireEvent.change(kitInput, { target: { files: [file('bad.spteam')] } })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toContain('Choose a valid review kit')
    // With no chosen file the kit is ignored.
    mocks.readReviewKit.mockClear()
    await act(async () => {
      fireEvent.change(kitInput, { target: { files: [] } })
    })
    expect(mocks.readReviewKit).not.toHaveBeenCalled()

    // Submit opens the original, which triggers an initial cut.
    fireEvent.submit(container.querySelector('form')!)
    expect(screen.getByRole('status').textContent).toContain('Verifying audio')
    await flush()
    expect(mocks.loadWasmModule).toHaveBeenCalled()
    expect(lastPost().request.action).toBe('open')
    expect(lastPost().wasmModule).toEqual({ module: true })
    respond(opened())
    expect(screen.getByText(/Verified original/)).toBeTruthy()
    expect(screen.getByText(/track-2.wav|track.wav/)).toBeTruthy()
    expect(screen.getByTestId('selection')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toContain('Checking this selection')
    await tick()
    expect(lastPost().request).toEqual({ action: 'cut', start: 0 })

    // Respond with a preview and verify the sign card.
    respond(preview())
    expect(screen.getByText('Sign this selection')).toBeTruthy()
    expect(screen.getByText(/Recut edition: recut-digest/)).toBeTruthy()
    expect(screen.getByText(/Editor: GEDITOR/)).toBeTruthy()

    // Verification dialog opens with context details.
    fireEvent.click(screen.getByRole('button', { name: /View verification details/ }))
    expect(screen.getByText('Verification details')).toBeTruthy()
    expect(screen.getByText(/Purchased date-1680000000/)).toBeTruthy()
    expect(screen.getByText(/Campaign: campaign-id/)).toBeTruthy()
    expect(screen.getByText(/Recipient: recipient-id/)).toBeTruthy()
    expect(screen.getByText('date-1700000000')).toBeTruthy()
    expect(screen.getByText('date-1690000000')).toBeTruthy()

    // Signing: cancelled signature, wallet error, then successful saved outputs.
    signWithWallet.mockResolvedValueOnce(undefined)
    fireEvent.click(screen.getByRole('button', { name: 'Sign recut with wallet' }))
    await flush()
    expect(screen.queryByRole('button', { name: 'Sign recut with wallet' })).toBeTruthy()
    expect(screen.queryByRole('status')).toBeNull()
    signWithWallet.mockRejectedValueOnce(new Error('denied'))
    fireEvent.click(screen.getByRole('button', { name: 'Sign recut with wallet' }))
    await flush()
    expect(screen.getByRole('alert').textContent).toContain('Connect the paying wallet and approve this recut.')
    signWithWallet.mockResolvedValueOnce('SIGNATURE')
    // Clicking a preview change while signing is disabled, but invalid changes are documented below.
    fireEvent.click(screen.getByRole('button', { name: 'Sign recut with wallet' }))
    await flush()
    expect(signWithWallet).toHaveBeenCalledWith('GEDITOR', 'recut-digest')
    expect(lastPost().request).toEqual({ action: 'wallet', digest: 'recut-digest', signature: 'SIGNATURE' })
    expect(lastPost().wasmModule).toBeUndefined()
    respond(saved())
    expect(screen.getByText('Verified recut')).toBeTruthy()

    // Download buttons call downloadBytes; a thrown error shows the alert.
    fireEvent.click(screen.getByRole('button', { name: 'Download listening WAV' }))
    expect(mocks.downloadBytes).toHaveBeenCalledWith('tx-hash', 'recut-digest', 'listening', new Uint8Array([2]))
    mocks.downloadBytes.mockImplementationOnce(() => {
      throw new Error('memory')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Download private licensed WAV' }))
    expect(screen.getByRole('alert').textContent).toContain('Download unavailable. Check memory and try again.')
    fireEvent.click(screen.getByRole('button', { name: 'Download private evidence backup' }))
    expect(mocks.downloadBytes).toHaveBeenCalledTimes(3)

    // Change files clears the original and returns to the uploader.
    fireEvent.click(screen.getByRole('button', { name: 'Change files' }))
    expect(screen.getByRole('button', { name: 'Verify original' })).toBeTruthy()
    expect(mocks.workers[0]!.terminated).toBe(true)

    // A fresh open response reuses the same worker instance if the worker was not cleared.
    fireEvent.submit(container.querySelector('form')!)
    await flush()
    expect(screen.getByRole('status').textContent).toContain('Verifying audio')
    respond(opened({ blocked: 'Drums · PERMISSION_DENIED · The grant allows only the fixed original.' }))
    expect(screen.getByRole('alert').textContent).toContain('A musician limited use to the original mix.')
    fireEvent.click(screen.getByRole('button', { name: /View detailed checks/ }))
    expect(screen.getByText(/PERMISSION_DENIED/)).toBeTruthy()
    expect(screen.queryByTestId('selection')).toBeNull()
  })

  it('handles example loading, short and blocked masters, selection errors, worker failures and error codes', async () => {
    const files = {
      wav: file('ready.wav'),
      brief: file('brief.json'),
      policy: file('policy.json'),
      validators: file('validators.toml'),
    }
    mocks.takeEditorFiles.mockReturnValue(files)
    const resolvers: Array<(value: unknown) => void> = []
    const onLoadExample = vi.fn(
      (signal: AbortSignal) =>
        new Promise<unknown>((resolve, reject) => {
          resolvers.push(resolve)
          signal.addEventListener('abort', () => reject(new Error('aborted')))
        }),
    ) as never
    const { container, unmount } = render(<RecutPanel active onLoadExample={onLoadExample} />)
    expect((screen.getByRole('button', { name: 'Verify original' }) as HTMLButtonElement).disabled).toBe(false)

    // Load example success, failure and loading state.
    fireEvent.click(screen.getByRole('button', { name: 'Load example master' }))
    expect(screen.getByText('Loading example…')).toBeTruthy()
    await act(async () => {
      resolvers[0]!({ ...files, wav: file('example.wav') })
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByText('example.wav')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Load example master' }))
    await act(async () => {
      resolvers[1]!(Promise.reject(new Error('network')))
      await Promise.resolve()
      await Promise.resolve()
    })
    expect(screen.getByRole('alert').textContent).toContain('Could not load example files.')

    // Worker failure clears state and points to verifying again.
    fireEvent.submit(container.querySelector('form')!)
    await flush()
    act(() => {
      worker().onerror?.()
    })
    expect(screen.getByRole('alert').textContent).toContain('Offline worker stopped.')
    expect(screen.getByRole('button', { name: 'Verify original' })).toBeTruthy()
    expect(worker().terminated).toBe(true)

    // WASM load failure also reports a stopped worker.
    mocks.loadWasmModule.mockRejectedValueOnce(new Error('wasm'))
    fireEvent.submit(container.querySelector('form')!)
    await flush()
    expect(screen.getByRole('alert').textContent).toContain('Offline worker stopped.')

    // Short master.
    fireEvent.submit(container.querySelector('form')!)
    await flush()
    respond(opened({ recipe: { masterFrames: 48000, tracks: [] } }))
    expect(screen.getByRole('alert').textContent).toContain('Choose an original that lasts at least six seconds.')
    fireEvent.click(screen.getByRole('button', { name: 'Change files' }))

    // Error variants from the worker.
    const messages: Array<[string, string]> = [
      ['CAMPAIGN_MISMATCH', 'Ask the producer for the original licensed for this campaign.'],
      ['RECIPIENT_MISMATCH', 'The client on the brief differs from the license.'],
      ['OUT_OF_SCOPE', 'Choose a use date within the license period.'],
      ['ARRANGEMENT_MISMATCH', 'This selection could not be verified.'],
      ['UNKNOWN_ERROR', 'This selection could not be verified.'],
    ]
    for (const [code, expected] of messages) {
      fireEvent.submit(container.querySelector('form')!)
      await flush()
      respond({ action: 'error', detail: code })
      expect(screen.getByRole('alert').textContent).toContain(expected)
    }

    // Open a valid original, then exercise invalid selection changes and a valid cut.
    fireEvent.submit(container.querySelector('form')!)
    await flush()
    respond(opened())
    expect(screen.getByRole('status').textContent).toContain('Checking this selection')
    await tick()
    expect(lastPost().request).toEqual({ action: 'cut', start: 0 })

    // Invalid selection frames show an error and stop the busy state.
    act(() => {
      mocks.selectionChange?.(-5)
    })
    expect(screen.getByRole('alert').textContent).toContain('Choose a start time that leaves six seconds of audio.')
    expect(screen.queryByRole('status')).toBeNull()
    act(() => {
      mocks.selectionChange?.(1.5)
    })
    expect(screen.getByRole('alert').textContent).toContain('Choose a start time that leaves six seconds of audio.')
    act(() => {
      mocks.selectionChange?.(48000)
    })
    expect(screen.getByRole('status').textContent).toContain('Checking this selection')
    await tick()
    expect(lastPost().request).toEqual({ action: 'cut', start: 48000 })

    // Preview for an inactive panel or non-testnet epoch prompts differently.
    respond(preview())
    expect(screen.getByText('Sign this selection')).toBeTruthy()
    expect(screen.getByText('Open Studio with the paying wallet to sign a new recut.')).toBeTruthy()

    // Load example unmount aborts the pending request without setting state.
    fireEvent.click(screen.getByRole('button', { name: 'Change files' }))
    fireEvent.click(screen.getByRole('button', { name: 'Load example master' }))
    unmount()
    expect(onLoadExample).toHaveBeenCalled()
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    // Re-render with wallet signer and non-testnet epoch to show the deployment message.
    mocks.takeEditorFiles.mockReturnValue(files)
    const second = render(<RecutPanel active signWithWallet={vi.fn()} />)
    fireEvent.submit(second.container.querySelector('form')!)
    await flush()
    respond(opened({ epoch: 'old-epoch' }))
    expect(screen.getByRole('status').textContent).toContain('Checking this selection')
    await tick()
    respond(preview())
    expect(screen.getByText('Use the matching Testnet deployment to sign.')).toBeTruthy()
    second.unmount()
  })
})
