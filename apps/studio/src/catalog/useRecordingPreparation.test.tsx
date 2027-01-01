// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

const normalizeMock = vi.hoisted(() =>
  vi.fn(async () => ({
    wavBytes: new Uint8Array([1, 2, 3, 4]),
    pcmDigest: 'a'.repeat(64),
    frames: 2,
    channels: 1,
    converted: false,
    pcm: new Int16Array([0, 0]),
    summary: 'Original PCM preserved',
    peakDb: -60,
    rmsDb: -60,
    clipping: false,
  })),
)

vi.mock('./audioConvert', () => ({
  formats: '.wav,.flac,.aiff',
  normalize: normalizeMock,
}))
vi.mock('./audioAnalysis', () => ({
  analyzeAudio: () => ({ bpm: null, musicalKey: null, camelot: null }),
}))

import { isSameOriginBlobUrl, useRecordingPreparation } from './useRecordingPreparation'

function Probe({ source }: { source: File }) {
  const { url, error, prepared } = useRecordingPreparation(source)
  return (
    <div>
      <span data-testid="url">{url}</span>
      <span data-testid="error">{error}</span>
      <span data-testid="ready">{prepared ? 'yes' : 'no'}</span>
    </div>
  )
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('isSameOriginBlobUrl and useRecordingPreparation', () => {
  it('accepts only same-origin blob URLs', () => {
    const origin = window.location.origin
    expect(isSameOriginBlobUrl(`blob:${origin}/550e8400-e29b-41d4-a716-446655440000`)).toBe(true)
    expect(isSameOriginBlobUrl('blob:null/550e8400-e29b-41d4-a716-446655440000')).toBe(false)
    expect(isSameOriginBlobUrl('blob:https://evil.example/550e8400-e29b-41d4-a716-446655440000')).toBe(false)
    expect(isSameOriginBlobUrl('javascript:alert(1)')).toBe(false)
    expect(isSameOriginBlobUrl('blob:javascript:alert(1)')).toBe(false)
    expect(isSameOriginBlobUrl(`${origin}/audio.wav`)).toBe(false)
    expect(isSameOriginBlobUrl('not-a-url')).toBe(false)
    expect(isSameOriginBlobUrl('')).toBe(false)
  })

  it('accepts local file:// and opaque blob:null URLs on file:// pages and rejects external origins', () => {
    const origLocation = window.location
    vi.stubGlobal('location', { protocol: 'file:', origin: 'file://' })
    try {
      expect(isSameOriginBlobUrl('blob:file:///550e8400-e29b-41d4-a716-446655440000')).toBe(true)
      expect(isSameOriginBlobUrl('blob:null/550e8400-e29b-41d4-a716-446655440000')).toBe(true)
      expect(isSameOriginBlobUrl('blob:https://evil.example/550e8400-e29b-41d4-a716-446655440000')).toBe(false)
      expect(isSameOriginBlobUrl('blob:null')).toBe(false)
    } finally {
      vi.stubGlobal('location', origLocation)
    }
  })

  it('rejects and revokes non-same-origin preview URLs returned by createObjectURL', async () => {
    const badUrl = 'blob:https://evil.example/550e8400-e29b-41d4-a716-446655440000'
    vi.spyOn(URL, 'createObjectURL').mockReturnValue(badUrl)
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'stem.wav', { type: 'text/html' })

    render(<Probe source={file} />)
    await waitFor(() => {
      expect(screen.getByTestId('error').textContent).toBe('Could not create a same-origin audio preview.')
    })
    expect(screen.getByTestId('url').textContent).toBe('')
    expect(screen.getByTestId('ready').textContent).toBe('no')
    expect(revoke).toHaveBeenCalledWith(badUrl)
  })

  it('uses a validated audio MIME type and revokes same-origin preview URLs on unmount', async () => {
    const goodUrl = `blob:${window.location.origin}/550e8400-e29b-41d4-a716-446655440000`
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue(goodUrl)
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
    const file = new File([new Uint8Array([1, 2, 3, 4])], 'stem.wav', { type: 'text/html' })

    const { unmount } = render(<Probe source={file} />)
    await waitFor(() => {
      expect(screen.getByTestId('url').textContent).toBe(goodUrl)
    })
    expect(screen.getByTestId('ready').textContent).toBe('yes')
    const passedBlob = create.mock.calls[0]![0] as Blob
    expect(passedBlob.type).toBe('audio/wav')
    unmount()
    expect(revoke).toHaveBeenCalledWith(goodUrl)
  })
})
