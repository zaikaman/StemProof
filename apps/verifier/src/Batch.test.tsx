// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  readWavForReview: vi.fn(),
  verify: vi.fn(),
  verifyBatch: vi.fn(),
  open: vi.fn(),
  click: vi.fn(),
  loadWasmModule: vi.fn(async () => ({})),
  workerPost: vi.fn(),
}))

vi.mock('@stemproof/wasm-source', () => ({ loadWasmModule: mocks.loadWasmModule }))
vi.mock('./files', () => ({ read: mocks.read, readWavForReview: mocks.readWavForReview }))
vi.mock('./session', () => ({ verify: mocks.verify, verifyBatch: mocks.verifyBatch }))
vi.mock('./Findings', () => ({
  recoveryFor: (reasons: string[]) => (reasons.includes('PCM_MISMATCH') ? 'Request the original master.' : undefined),
}))
vi.mock('./DeliverySpec', () => ({ DeliverySpec: () => <div>Delivery spec</div> }))
vi.mock('./worker?worker&inline', () => ({
  default: class {
    onerror = null
    onmessage: ((e: { data: unknown }) => void) | null = null
    onmessageerror = null
    postMessage(msg: unknown) {
      mocks.workerPost(this, msg)
    }
    terminate = vi.fn()
  },
}))

import { Batch } from './Batch'

const brief = {
  schema: 'stemproof/brief/2',
  editions: [
    { label: 'Main Edition', editionDigest: 'edition-1', frames: 48_000 },
    { label: 'Missing Edition', editionDigest: 'edition-missing', frames: 24_000 },
  ],
}
const inputs = {
  brief: new File(['{}'], 'brief.json', { type: 'application/json' }),
  policy: new File(['policy'], 'policy.json', { type: 'application/json' }),
  validators: new File(['validators'], 'validators.toml', { type: 'text/plain' }),
}
const passReport = {
  overall: 'pass',
  context: { editionDigest: 'edition-1' },
  findings: [
    { check: 'scope', status: 'pass', reason: 'OK', detail: 'Rights match' },
    { check: 'settlement', status: 'pass', reason: 'OK', detail: 'Payment match' },
    { check: 'edition', status: 'pass', reason: 'OK', detail: 'Licensed edition' },
    { check: 'audio', status: 'pass', reason: 'OK', detail: 'Audio match' },
  ],
}
const failReport = {
  overall: 'fail',
  context: { editionDigest: 'edition-2' },
  findings: [
    { check: 'scope', status: 'fail', reason: 'CAMPAIGN_MISMATCH', detail: 'Wrong campaign' },
    { check: 'settlement', status: 'fail', reason: 'INVALID_PROOF', detail: 'Bad proof' },
    { check: 'edition', status: 'fail', reason: 'EDITION_MISMATCH', detail: 'Wrong edition' },
    { check: 'audio', status: 'fail', reason: 'PCM_MISMATCH', detail: 'Audio differs' },
  ],
}
const originalCreate = URL.createObjectURL
const originalRevoke = URL.revokeObjectURL

function chooseFolder(files: File[]) {
  const input = document.querySelector('input[webkitdirectory]') as HTMLInputElement
  fireEvent.change(input, { target: { files } })
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.read.mockImplementation(async (file: File, kind: string) => {
    if (kind === 'brief') return new TextEncoder().encode(JSON.stringify(brief))
    if (kind === 'wav') return new Uint8Array([file.name.startsWith('pass') ? 1 : 2])
    return new Uint8Array([3])
  })
  mocks.readWavForReview.mockImplementation(async (file: File) =>
    new Uint8Array([file.name.startsWith('pass') ? 1 : 2]),
  )
  mocks.verify.mockImplementation(async (request: { wav: Uint8Array }) => ({
    report: request.wav[0] === 1 ? passReport : failReport,
    audio: { master: new Int16Array(96_000) },
  }))
  mocks.verifyBatch.mockImplementation(async (request: { wav: Uint8Array }) => ({
    result: {
      report: request.wav[0] === 1 ? passReport : failReport,
      audio: undefined,
      frames: 48_000,
    },
  }))
  URL.createObjectURL = vi.fn(() => 'blob:batch')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    mocks.click(this.download)
  })
})
afterEach(() => {
  cleanup()
  URL.createObjectURL = originalCreate
  URL.revokeObjectURL = originalRevoke
  vi.restoreAllMocks()
})

describe('Batch', () => {
  it('reports trust read failures and clears the selection', async () => {
    mocks.read.mockRejectedValueOnce(new Error('read failed'))
    render(<Batch files={inputs} open={mocks.open} />)
    chooseFolder([new File([new Uint8Array([1])], 'mix.wav')])
    await screen.findByText('Check the supplied brief and trust files.')
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByText('Select WAV files to compare.')).toBeTruthy()
  })

  it('checks masters, filters, attaches evidence, opens a result and exports JSON', async () => {
    render(<Batch files={inputs} open={mocks.open} />)
    expect(screen.getByText('Select WAV files to compare.')).toBeTruthy()
    chooseFolder([
      new File([new Uint8Array([1])], 'pass.wav'),
      new File([new Uint8Array([2])], 'fail.wav'),
      new File([new Uint8Array([3])], 'fail.stpf'),
    ])
    await screen.findByText('2 of 2 checked · 1 eligible · 1 ready to deliver')
    expect(screen.getByText('Missing requested audio · Missing Edition')).toBeTruthy()
    expect(screen.getByText('Licensed edition')).toBeTruthy()
    expect(screen.getByText('Audio mismatch. Request the original master.')).toBeTruthy()
    expect(screen.getByText('Evidence · fail.stpf')).toBeTruthy()
    expect(screen.getAllByText(/Request the original master\./).length).toBeGreaterThanOrEqual(1)

    const timeout = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void) => {
      fn()
      return 0
    }) as never)
    fireEvent.click(screen.getByRole('button', { name: 'Export combined report (JSON)' }))
    timeout.mockRestore()
    expect(URL.createObjectURL).toHaveBeenCalledWith(expect.any(Blob))
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:batch')
    expect(mocks.click).toHaveBeenCalledWith('stemproof-batch.json')
    const exported = await (URL.createObjectURL as ReturnType<typeof vi.fn>).mock.calls[0]![0].text()
    const report = JSON.parse(exported)
    expect(report).toMatchObject({
      schema: 'stemproof/batch/1',
      missingEditions: ['Missing Edition'],
      total: 2,
      eligible: 1,
      deliverable: 1,
    })
    expect(report.results[0]).toMatchObject({ name: 'pass.wav', deliver: 'Yes', campaign: 'Pass', payment: 'Pass' })
    expect(report.results[1]).toMatchObject({ name: 'fail.wav', backup: 'fail.stpf', deliver: 'No', approvedEdition: 'Fail' })

    const filter = screen.getByLabelText('Filter batch results')
    fireEvent.change(filter, { target: { value: 'fail' } })
    expect(document.querySelector('.batch-matrix-count')?.textContent).toBe('1 file')
    fireEvent.change(filter, { target: { value: 'all' } })
    expect(document.querySelector('.batch-matrix-count')?.textContent).toBe('2 files')

    fireEvent.change(screen.getByLabelText('Attach evidence to fail.wav'), {
      target: { files: [new File([new Uint8Array([4])], 'replacement.stpf')] },
    })
    await screen.findByText('2 of 2 checked · 1 eligible · 1 ready to deliver')
    await waitFor(() => expect(screen.getByText('Evidence · replacement.stpf')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Open result for fail.wav' }))
    expect(mocks.open).toHaveBeenCalledWith(expect.objectContaining({
      'wav-a': expect.any(File),
      'backup-a': expect.any(File),
    }))
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByText('Select WAV files to compare.')).toBeTruthy()
  })

  it('recovers stripped files via single-pass digest lookup without duplicating review', async () => {
    mocks.verifyBatch.mockResolvedValueOnce({
      needsBackup: { masterDigest: 'deadbeef', frames: 48_000 },
      wav: new Uint8Array([1]),
    })
    mocks.verify.mockResolvedValueOnce({
      report: passReport,
      audio: undefined,
      frames: 48_000,
    })
    mocks.workerPost.mockImplementation((worker: { onmessage: ((e: { data: unknown }) => void) | null }) => {
      queueMicrotask(() => worker.onmessage?.({ data: { masterDigest: 'deadbeef' } }))
    })
    render(<Batch files={inputs} open={mocks.open} />)
    chooseFolder([
      new File([new Uint8Array([1])], 'stripped.wav'),
      new File([new Uint8Array([9])], 'renamed.stpf'),
    ])
    await screen.findByText('1 of 1 checked · 1 eligible · 1 ready to deliver')
    expect(mocks.verifyBatch).toHaveBeenCalledTimes(1)
    expect(mocks.verify).toHaveBeenCalledTimes(1)
    expect(mocks.verify).toHaveBeenCalledWith(
      expect.objectContaining({ includeAudio: false, backup: new Uint8Array([3]) }),
      expect.any(AbortSignal),
      expect.any(Function),
      expect.any(Function),
    )
    expect(screen.getByText(/matched by audio digest to renamed\.stpf/)).toBeTruthy()
  })

  it('deduplicates paired backups via cached backupMeta without slicing files', async () => {
    const meta = { masterDigest: 'deadbeef', sha256: 'same-hash' }
    mocks.verifyBatch
      .mockResolvedValueOnce({ result: { report: passReport, audio: undefined, frames: 48_000, backupMeta: meta } })
      .mockResolvedValueOnce({ result: { report: passReport, audio: undefined, frames: 48_000, backupMeta: meta } })
      .mockResolvedValueOnce({ needsBackup: { masterDigest: 'deadbeef', frames: 48_000 }, wav: new Uint8Array([1]) })
    mocks.verify.mockResolvedValueOnce({ report: passReport, audio: undefined, frames: 48_000 })

    const b1 = new File([new Uint8Array([9])], 'one.stpf')
    const b2 = new File([new Uint8Array([9])], 'two.stpf')
    const sliceSpy1 = vi.spyOn(b1, 'slice')
    const sliceSpy2 = vi.spyOn(b2, 'slice')

    render(<Batch files={inputs} open={mocks.open} />)
    chooseFolder([
      new File([new Uint8Array([1])], 'one.wav'),
      b1,
      new File([new Uint8Array([1])], 'two.wav'),
      b2,
      new File([new Uint8Array([1])], 'stripped.wav'),
    ])
    await screen.findByText('3 of 3 checked · 3 eligible · 3 ready to deliver')
    expect(sliceSpy1).not.toHaveBeenCalled()
    expect(sliceSpy2).not.toHaveBeenCalled()
    expect(screen.getByText(/matched by audio digest to one\.stpf/)).toBeTruthy()
  })

  it('flags distinct orphan backups via streaming worker SHA-256', async () => {
    mocks.verifyBatch.mockResolvedValueOnce({
      needsBackup: { masterDigest: 'deadbeef', frames: 48_000 },
      wav: new Uint8Array([1]),
    })
    mocks.verify.mockResolvedValueOnce({
      report: {
        overall: 'unknown',
        context: { masterDigest: 'deadbeef' },
        findings: [{ check: 'structure', status: 'unknown', reason: 'EVIDENCE_MISSING', detail: 'Missing' }],
      },
      audio: undefined,
      frames: 48_000,
    })
    let hashCalls = 0
    mocks.workerPost.mockImplementation(
      (worker: { onmessage: ((e: { data: unknown }) => void) | null }, msg: { kind?: string }) => {
        queueMicrotask(() => {
          if (msg.kind === 'peek') worker.onmessage?.({ data: { masterDigest: 'deadbeef' } })
          else if (msg.kind === 'hash-init' || msg.kind === 'hash-update') worker.onmessage?.({ data: { hashAck: true } })
          else if (msg.kind === 'hash-finish') worker.onmessage?.({ data: { sha256: 'hash-' + ++hashCalls } })
        })
      },
    )
    render(<Batch files={inputs} open={mocks.open} />)
    chooseFolder([
      new File([new Uint8Array([1])], 'stripped.wav'),
      new File([new Uint8Array([2])], 'orphan-a.stpf'),
      new File([new Uint8Array([3])], 'orphan-b.stpf'),
    ])
    await screen.findByText('1 of 1 checked · 0 eligible · 0 ready to deliver')
    expect(screen.getByText(/Multiple backups match this audio/)).toBeTruthy()
    expect(hashCalls).toBe(2)
  })
})
