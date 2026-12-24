// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RATE } from '../timeline/units'
import type { Session } from '../audio/arrange'

type PdfJob = {
  promise: Promise<{ numPages: number; getPage: (page: number) => Promise<{ getTextContent: () => Promise<{ items: Array<{ str: string }> }> }> }>
  destroy: ReturnType<typeof vi.fn>
  onPassword: undefined | (() => void)
}

const controls = vi.hoisted(() => ({
  render: vi.fn(),
  ask: vi.fn(),
  analyzeAudio: vi.fn(),
  getDocument: vi.fn(),
  job: {
    promise: Promise.resolve({ numPages: 1, getPage: async (n: number) => ({ getTextContent: async () => ({ items: [{ str: 'Page ' + n }] }) }) }),
    destroy: vi.fn(async () => {}),
    onPassword: undefined as undefined | (() => void),
  } as PdfJob,
}))

vi.mock('./audio', () => ({ render: controls.render }))
vi.mock('./client', () => ({ ask: controls.ask }))
vi.mock('../catalog/audioAnalysis', () => ({ analyzeAudio: controls.analyzeAudio }))
vi.mock('pdfjs-dist', () => ({ GlobalWorkerOptions: {}, getDocument: controls.getDocument }))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/pdf.worker.js' }))

import { Advice } from './Advice'

const originalAudio = globalThis.OfflineAudioContext
beforeEach(() => {
  controls.render.mockReset()
  controls.ask.mockReset()
  controls.analyzeAudio.mockReset()
  controls.getDocument.mockReset()
  controls.job = {
    promise: Promise.resolve({ numPages: 2, getPage: async (n: number) => ({ getTextContent: async () => ({ items: [{ str: 'Page ' + n }] }) }) }),
    destroy: vi.fn(async () => {}),
    onPassword: undefined,
  }
  controls.analyzeAudio.mockReturnValue({ bpm: 120, musicalKey: 'C major', energy: 0.4 })
  controls.render.mockResolvedValue(new Blob([new Uint8Array([1, 2, 3]).buffer], { type: 'audio/wav' }))
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = vi.fn(async () => ({
        duration: 1,
        numberOfChannels: 2,
        length: 2,
        getChannelData: (channel: number) => new Float32Array([channel ? 0.2 : 0.1, channel ? -0.4 : 0.3]),
      }))
    },
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  if (originalAudio) globalThis.OfflineAudioContext = originalAudio
})

const session = {
  sources: [{ id: 's1', name: 'Drums', channels: 1, frames: RATE, pcm: new Uint8Array(2) }],
  tracks: [{ gain: 32767, pan: 0, mute: false }],
  clips: [{ source: 0, track: 0, start: 0, from: 0, to: RATE }],
} as unknown as Session

describe('Advice', () => {
  it('measures the preview, sends text for suggestions and clears state', async () => {
    controls.ask.mockResolvedValue({ notes: [{ evidence: 'Peak is high', suggestion: 'Lower the clip.' }] })
    const { rerender } = render(<Advice session={session} send={undefined as never} />)
    fireEvent.click(document.querySelector('summary')!)
    fireEvent.click(screen.getByRole('button', { name: 'Measure preview' }))
    await screen.findByText('Local mix measurements')
    expect(controls.render).toHaveBeenCalledWith(session, expect.any(AbortSignal))
    const prompt = screen.getByText(/Protected preview · 1 s\. Estimates: 120 BPM, C major, energy 0.4\./)
    expect(prompt.textContent).toContain('RMS / peak (dBFS)')
    expect(prompt.textContent).toContain('Clip ranges (s): 0–1')
    expect(screen.getByText(/Suggestions cannot change a campaign/)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Send shown text for suggestions' }))
    await screen.findByText('Peak is high')
    expect(controls.ask).toHaveBeenCalledWith(
      { action: 'critique', prompt: prompt.textContent },
      expect.any(AbortSignal),
      '',
      undefined,
    )
    expect(screen.getByText(/Lower the clip\./)).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Remove text' }))
    expect(screen.queryByText('Local mix measurements')).toBeNull()
    expect(screen.queryByText('Peak is high')).toBeNull()

    rerender(<Advice session={{ ...session }} send={undefined as never} />)
    expect(screen.queryByText('Local mix measurements')).toBeNull()
  })

  it('reports analysis errors and cancels pending work', async () => {
    controls.render.mockRejectedValueOnce(new Error('Could not render this preview.'))
    render(<Advice session={session} send={undefined as never} />)
    fireEvent.click(screen.getByRole('button', { name: 'Measure preview' }))
    await screen.findByText('Could not render this preview.')

    let rejectRender: (reason?: unknown) => void = () => {}
    controls.render.mockImplementationOnce((_session: unknown, signal: AbortSignal) => {
      return new Promise((_, reject) => {
        rejectRender = reject
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    })
    fireEvent.click(screen.getByRole('button', { name: 'Measure preview' }))
    await screen.findByText('Working…')
    fireEvent.click(screen.getByRole('button', { name: 'Cancel analysis' }))
    await waitFor(() => expect(screen.queryByText('Working…')).toBeNull())
    expect(rejectRender).toBeTruthy()

    controls.ask.mockRejectedValueOnce(new Error('Provider refused.'))
    controls.render.mockResolvedValueOnce(new Blob([new Uint8Array([1]).buffer]))
    fireEvent.click(screen.getByRole('button', { name: 'Measure preview' }))
    await screen.findByText('Local mix measurements')
    fireEvent.click(screen.getByRole('button', { name: 'Send shown text for suggestions' }))
    await screen.findByText('Provider refused.')

    controls.ask.mockRejectedValueOnce('bad')
    fireEvent.click(screen.getByRole('button', { name: 'Send shown text for suggestions' }))
    await screen.findByText('Could not analyze this selection.')
  })

  it('analyzes right-only and opposite-phase stereo previews', async () => {
    let channels = [
      new Float32Array([0, 0, 0, 0]),
      new Float32Array([0.5, -0.5, 0.25, -0.25]),
    ]
    vi.stubGlobal(
      'OfflineAudioContext',
      class {
        decodeAudioData = vi.fn(async () => ({
          duration: 1,
          numberOfChannels: 2,
          length: 4,
          getChannelData: (channel: number) => channels[channel]!,
        }))
      },
    )
    render(<Advice session={session} send={undefined as never} />)
    fireEvent.click(document.querySelector('summary')!)
    fireEvent.click(screen.getByRole('button', { name: 'Measure preview' }))
    await screen.findByText('Local mix measurements')
    expect(controls.analyzeAudio.mock.calls[0]![0]).toEqual(new Int16Array([16384, -16384, 8192, -8192]))

    channels = [
      new Float32Array([0.5, -0.5, 0.25, -0.25]),
      new Float32Array([-0.5, 0.5, -0.25, 0.25]),
    ]
    fireEvent.click(screen.getByRole('button', { name: 'Remove text' }))
    fireEvent.click(screen.getByRole('button', { name: 'Measure preview' }))
    await screen.findByText('Local mix measurements')
    expect(controls.analyzeAudio.mock.calls[1]![0]).toEqual(new Int16Array([16384, -16384, 8192, -8192]))
  })

  it('extracts local PDF text and rejects invalid documents', async () => {
    controls.getDocument.mockImplementation(() => controls.job)
    render(<Advice session={session} send={undefined as never} />)
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    const pdf = new File(['%PDF'], 'brief.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [pdf] } })
    await screen.findByText('brief.pdf')
    const preview = screen.getByText(/Page 1 · Page 1/)
    expect(preview.textContent).toContain('Page 2 · Page 2')
    expect(controls.job.destroy).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Remove text' }))
    const wrong = new File(['x'], 'notes.txt', { type: 'text/plain' })
    fireEvent.change(input, { target: { files: [wrong] } })
    await screen.findByText('Choose a PDF under 4 MiB.')

    const huge = new File([new Uint8Array(4 * 1024 * 1024 + 1)], 'huge.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [huge] } })
    await screen.findByText('Choose a PDF under 4 MiB.')

    controls.job = {
      promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items: [] }) }) }),
      destroy: vi.fn(async () => {}),
      onPassword: undefined,
    }
    controls.getDocument.mockImplementation(() => controls.job)
    const empty = new File(['%PDF'], 'empty.pdf', { type: 'application/pdf' })
    fireEvent.change(input, { target: { files: [empty] } })
    await screen.findByText('No extractable text in the first ten pages.')

    controls.job = {
      promise: Promise.resolve({ numPages: 1, getPage: async () => ({ getTextContent: async () => ({ items: [{ str: 'Text' }] }) }) }),
      destroy: vi.fn(async () => {}),
      onPassword: undefined,
    }
    controls.getDocument.mockImplementation(() => {
      const job = controls.job
      queueMicrotask(() => job.onPassword?.())
      return job
    })
    fireEvent.change(input, { target: { files: [pdf] } })
    await screen.findByText('brief.pdf')
    expect(controls.job.destroy).toHaveBeenCalled()
  })
})
