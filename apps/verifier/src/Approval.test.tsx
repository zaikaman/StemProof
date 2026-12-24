// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  loadWasmModule: vi.fn(async () => ({})),
  initSync: vi.fn(),
  verifyDecision: vi.fn(),
  formFiles: {} as Record<string, File | undefined>,
}))

vi.mock('@stemproof/wasm-source', () => ({ loadWasmModule: mocks.loadWasmModule }))
vi.mock('@stemproof/generated/stemproof.js', () => ({
  initSync: mocks.initSync,
  verifyDecision: mocks.verifyDecision,
}))
vi.mock('@stemproof/ui', () => ({
  IconChevronDown: () => <span />,
  IconShieldCheck: () => <span />,
  StatusBadge: ({ tone, children }: { tone: string; children: React.ReactNode }) => (
    <span data-tone={tone}>{children}</span>
  ),
}))

import { Approval } from './Approval'

function setFiles(container: HTMLElement, files: Partial<Record<'receipt' | 'keys' | 'audio', File>>) {
  for (const [name, file] of Object.entries(files)) {
    mocks.formFiles[name] = file
    const input = container.querySelector(`input[name="${name}"]`) as HTMLInputElement
    fireEvent.change(input, { target: { files: file ? [file] : [] } })
  }
}

function file(name: string, content = 'x') {
  return new File([content], name, { type: 'application/json' })
}

beforeEach(() => {
  vi.resetAllMocks()
  mocks.loadWasmModule.mockResolvedValue({})
  mocks.formFiles = {}
  vi.stubGlobal(
    'FormData',
    class {
      get(name: string) {
        return mocks.formFiles[name] ?? new File([], name)
      }
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('Approval', () => {
  it('verifies a saved decision offline and renders all status details', async () => {
    const onResult = vi.fn()
    mocks.verifyDecision.mockReturnValue(
      JSON.stringify({
        browser: 'pass',
        service: 'unknown',
        audio: 'fail',
        decidedAt: '2025-01-01T00:00:00Z',
        keyId: 'key-1',
        event: {
          versionNumber: 2,
          label: 'Final cut',
          decision: 'approve',
          authorName: 'Mira',
          reviewId: 'review-1',
          versionId: 'version-1',
          campaignLabel: 'Launch',
          campaignId: null,
          previewHash: 'abc',
          editionDigest: null,
          browserKey: 'browser-key',
        },
      }),
    )
    const { container } = render(<Approval onResult={onResult} />)
    expect(screen.getByText('Check a review decision offline')).toBeTruthy()
    const form = container.querySelector('form') as HTMLFormElement
    setFiles(container, { receipt: file('receipt.json', 'receipt'), keys: file('keys.json', 'keys') })
    expect(onResult).toHaveBeenLastCalledWith(undefined)

    setFiles(container, {
      receipt: file('receipt.json', 'receipt'),
      keys: file('keys.json', 'keys'),
      audio: file('preview.wav', 'wav'),
    })
    await act(async () => {
      fireEvent.submit(form)
    })
    await waitFor(() => expect(onResult).toHaveBeenCalledWith(expect.objectContaining({ browser: 'pass', service: 'unknown', audio: 'fail' })))
    expect(mocks.initSync).toHaveBeenCalledWith({ module: {} })
    expect(mocks.verifyDecision).toHaveBeenCalled()
    const args = mocks.verifyDecision.mock.calls[0]!
    expect(args[2]).toBeInstanceOf(Uint8Array)
    expect((args[2] as Uint8Array).length).toBe(3)

    expect(screen.getByText('Browser · pass')).toBeTruthy()
    expect(screen.getByText('Service · unknown')).toBeTruthy()
    expect(screen.getByText('Preview · fail')).toBeTruthy()
    expect(screen.getByText(/Ask the trust administrator/)).toBeTruthy()
    expect(screen.getByText(/These bytes differ/)).toBeTruthy()
    expect(screen.getByText(/Campaign label · Launch \/ ID · Unavailable/)).toBeTruthy()
    expect(screen.getByText(/Licensed edition · No linked edition/)).toBeTruthy()
    expect(screen.getByText(/Recorded claim · V2 · Final cut · approve/)).toBeTruthy()
  })

  it('passes undefined audio for an empty WAV, renders unknown audio and catches invalid files', async () => {
    const onResult = vi.fn()
    mocks.verifyDecision.mockReturnValue(
      JSON.stringify({
        browser: 'fail',
        service: 'pass',
        audio: 'unknown',
        decidedAt: 'now',
        keyId: 'key-2',
        event: {
          versionNumber: 1,
          label: 'Draft',
          decision: 'reject',
          authorName: 'Nia',
          reviewId: 'r',
          versionId: 'v',
          campaignLabel: 'C',
          campaignId: 'camp',
          previewHash: 'p',
          editionDigest: 'ed',
          browserKey: 'bk',
        },
      }),
    )
    const { container } = render(<Approval onResult={onResult} />)
    const form = container.querySelector('form') as HTMLFormElement
    setFiles(container, {
      receipt: file('receipt.json'),
      keys: file('keys.json'),
      audio: new File([], 'empty.wav'),
    })
    await act(async () => {
      fireEvent.submit(form)
    })
    await waitFor(() => expect(screen.getByText('Browser · fail')).toBeTruthy())
    expect(mocks.verifyDecision.mock.calls[0]![2]).toBeUndefined()
    expect(screen.getByText('Service · pass')).toBeTruthy()
    expect(screen.getByText('Preview · unknown')).toBeTruthy()
    expect(screen.getByText(/Supply the exact listening copy/)).toBeTruthy()

    // Oversized receipt fails via the size guard.
    const big = new File([new Uint8Array(131073)], 'big.json')
    setFiles(container, { receipt: big })
    await act(async () => {
      fireEvent.submit(form)
    })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Cannot read this receipt or key list. Check the original JSON and file sizes.'))
    expect(onResult).toHaveBeenLastCalledWith(undefined)
  })

  it('reports verifyDecision failures', async () => {
    mocks.verifyDecision.mockImplementation(() => {
      throw new Error('bad receipt')
    })
    const { container } = render(<Approval onResult={vi.fn()} />)
    setFiles(container, { receipt: file('receipt.json'), keys: file('keys.json') })
    await act(async () => {
      fireEvent.submit(container.querySelector('form') as HTMLFormElement)
    })
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Cannot read this receipt or key list. Check the original JSON and file sizes.'))
  })
})
