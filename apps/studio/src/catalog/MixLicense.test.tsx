// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { WalletProvider } from '../wallet/WalletContext'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  listCollections: vi.fn(),
  listFavorites: vi.fn(),
  toggleFavorite: vi.fn(),
  toggleStemInCollection: vi.fn(),
  normalize: vi.fn(),
  analyzeAudio: vi.fn(),
  importRecording: vi.fn(),
  levels: vi.fn(),
  reload: vi.fn(),
  add: vi.fn(),
  start: vi.fn(),
  submit: vi.fn(),
  onConnectWallet: vi.fn(),
  onStageChange: vi.fn(),
  plays: [] as Array<{ src: string; play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn>; onended: (() => void) | null }>,
}))

vi.mock('../marketplace/favorites', () => ({
  listCollections: mocks.listCollections,
  listFavorites: mocks.listFavorites,
  toggleFavorite: mocks.toggleFavorite,
  toggleStemInCollection: mocks.toggleStemInCollection,
}))
vi.mock('./audioConvert', () => ({ formats: '.wav,.flac,.mp3', normalize: mocks.normalize }))
vi.mock('./audioAnalysis', () => ({ analyzeAudio: mocks.analyzeAudio }))
vi.mock('../audio/arrange', () => ({ importRecording: mocks.importRecording }))
vi.mock('../audio/levels', () => ({
  levels: mocks.levels,
  formatDb: (db: number) => db.toFixed(1),
}))
vi.mock('./arrangement', () => ({
  backupMix: vi.fn(),
  restoreMix: vi.fn(),
  packName: (row: { tags?: string[] }) => row.tags?.find((tag) => tag.startsWith('Pack: '))?.slice(6),
  editRights: [
    [4, 'Trim'],
    [8, 'Offset'],
    [16, 'Gain'],
    [64, 'Recut'],
  ],
  previewUrl: (row: { id: string }) => '/api/v3/stems/' + row.id + '/preview',
}))
vi.mock('./api', () => ({
  download: vi.fn(),
  isPreviewOnly: (row: { grant: { allowedFlags: number } }) => (row.grant.allowedFlags & 3) !== 3,
}))
vi.mock('../workspace/campaignStore', () => ({ recordDownload: vi.fn() }))
vi.mock('../workspace/store', () => ({ licenseStatus: () => 'Active' }))
vi.mock('../timeline/ArrangementLane', () => ({ seconds: (frames: number) => frames / 48000 }))
vi.mock('./LicenseFace', () => ({ LicenseFace: () => null }))
vi.mock('./RecordingCover', () => ({ RecordingCover: () => null }))
vi.mock('./LicenseScreen', () => ({ Receipt: () => null }))
vi.mock('./OrderSummary', () => ({ OrderSummary: () => null }))
vi.mock('./ReportRecording', () => ({ ReportRecording: () => null }))

import { Catalog, PublishRecording } from './MixLicense'

const originalCreate = URL.createObjectURL
const originalRevoke = URL.revokeObjectURL
const originalAudio = globalThis.Audio

function listing(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    title: id === 'row-1' ? 'Warm Drums' : 'Bright Keys',
    artistName: 'Mira',
    tags: id === 'row-1' ? ['Pack: First', 'Warm'] : [],
    genre: 'Electronic',
    bpm: 120,
    musicalKey: 'C major',
    frames: 96000,
    channels: 2,
    seeded: true,
    active: true,
    durationSeconds: 2,
    grant: {
      networkId: 'n',
      checkout: 'c',
      nativeSac: 's',
      source: id === 'row-1' ? 'abcd' : 'ef01',
      musician: 'm',
      payee: id === 'row-1' ? 'other' : 'me',
      minPrice: '20000000',
      validFrom: '1700000000',
      validUntil: '2100000000',
      allowedFlags: id === 'row-2' ? 0 : 1023,
      agreementDigest: 'd',
      slot: 0,
    },
    grantSignature: 'sig',
    agreement: 'Terms for ' + id,
    ...overrides,
  } as never
}

const rows = [listing('row-1'), listing('row-2')]

function file(name = 'mix.wav') {
  return new File([new Uint8Array([1, 2, 3, 4])], name, { type: 'audio/wav' })
}

beforeEach(() => {
  for (const key of [
    'listCollections', 'listFavorites', 'toggleFavorite', 'toggleStemInCollection', 'normalize',
    'analyzeAudio', 'importRecording', 'levels', 'reload', 'add', 'start', 'submit', 'onConnectWallet', 'onStageChange',
  ] as const) mocks[key].mockReset()
  mocks.plays.length = 0
  mocks.listFavorites.mockResolvedValue([{ stemId: 'row-1', addedAt: 1 }])
  mocks.listCollections.mockResolvedValue([{ id: 'c1', name: 'Focus', stemIds: ['row-1'], updatedAt: 1 }])
  mocks.toggleFavorite.mockImplementation(async (id: string) => id !== 'row-1')
  mocks.toggleStemInCollection.mockImplementation(async (collectionId: string) => ({
    id: collectionId,
    name: 'Focus',
    stemIds: [],
    updatedAt: 2,
  }))
  mocks.importRecording.mockImplementation(async (input: File) => ({
    id: 'rec-1',
    name: input.name,
    channels: 2,
    frames: 96000,
    pcm: new Uint8Array(new Int16Array([100, 200, 300, 400]).buffer),
  }))
  mocks.normalize.mockResolvedValue({
    wavBytes: new Uint8Array([9, 9]),
    pcmDigest: 'rec-1',
    channels: 2,
    frames: 96000,
    converted: false,
    pcm: new Int16Array([100, 200, 300, 400]),
  })
  mocks.analyzeAudio.mockReturnValue({ bpm: 128, musicalKey: 'C major', camelot: '8B' })
  mocks.levels.mockReturnValue({ peakDb: -1.2, rmsDb: -12.5, clipping: false })
  URL.createObjectURL = vi.fn(() => `blob:${window.location.origin}/preview`)
  URL.revokeObjectURL = vi.fn()
  vi.stubGlobal(
    'Audio',
    class {
      src: string
      play = vi.fn(async () => {})
      pause = vi.fn()
      onended: (() => void) | null = null
      constructor(src = '') {
        this.src = src
        mocks.plays.push(this)
      }
    },
  )
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
})
afterEach(() => {
  cleanup()
  URL.createObjectURL = originalCreate
  URL.revokeObjectURL = originalRevoke
  if (originalAudio) globalThis.Audio = originalAudio
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('MixLicense Catalog', () => {
  it('browses, filters, previews, favorites and edits collections', async () => {
    render(
      <Catalog
        rows={rows}
        reload={mocks.reload}
        add={mocks.add}
        start={mocks.start}
        account="me"
        selected={[]}
        loading={false}
      />,
    )
    await screen.findByText('Warm Drums')
    expect(screen.getByText(/Filters · 2 of 2/)).toBeTruthy()
    expect(screen.getAllByText('Yours · 0 XLM').length).toBeGreaterThanOrEqual(1)
    expect(screen.getByText('2 XLM')).toBeTruthy()

    // Favorites toggle.
    const fav = screen.getByRole('button', { name: 'Favorite Warm Drums' })
    expect(fav.textContent).toBe('Saved')
    fireEvent.click(fav)
    await waitFor(() => expect(fav.textContent).toBe('Save'))
    mocks.toggleFavorite.mockResolvedValueOnce(true)
    fireEvent.click(fav)
    await waitFor(() => expect(fav.textContent).toBe('Saved'))
    mocks.toggleFavorite.mockRejectedValueOnce(new Error('quota'))
    fireEvent.click(fav)
    await screen.findByText('Cannot save favorites in this browser.')

    // Collections buttons and failure.
    fireEvent.click(screen.getByRole('button', { name: 'Remove from Focus' }))
    await waitFor(() => expect(mocks.toggleStemInCollection).toHaveBeenCalledWith('c1', 'row-1'))
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Save to Focus' }).length).toBeGreaterThan(0))
    mocks.toggleStemInCollection.mockRejectedValueOnce(new Error('no'))
    fireEvent.click(screen.getAllByRole('button', { name: 'Save to Focus' })[0]!)
    await screen.findByText('Cannot update this collection.')

    // Audio previews: play, natural end, manual stop and failure.
    fireEvent.click(screen.getByRole('button', { name: 'Play preview of Warm Drums' }))
    expect(mocks.plays).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Stop preview of Warm Drums' })).toBeTruthy()
    await act(async () => mocks.plays[0]!.onended?.())
    expect(screen.getByRole('button', { name: 'Play preview of Warm Drums' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Play preview of Warm Drums' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop preview of Warm Drums' }))
    expect(mocks.plays[1]!.pause).toHaveBeenCalled()
    mocks.plays[2] = {
      src: '',
      play: vi.fn(async () => {
        throw Error('denied')
      }),
      pause: vi.fn(),
      onended: null,
    }
    vi.stubGlobal(
      'Audio',
      class {
        src = ''
        play = vi.fn(async () => {
          throw Error('denied')
        })
        pause = vi.fn()
        onended: (() => void) | null = null
        constructor(src = '') {
          this.src = src
          mocks.plays.push(this as never)
        }
      },
    )
    fireEvent.click(screen.getByRole('button', { name: 'Play preview of Bright Keys' }))
    await screen.findByText('Could not play the preview for Bright Keys.')

    // Refresh and filter controls.
    fireEvent.click(screen.getByRole('button', { name: 'Refresh catalog' }))
    expect(mocks.reload).toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText('Search recordings'), { target: { value: 'drums' } })
    fireEvent.change(screen.getByLabelText('Musical pack'), { target: { value: 'First' } })
    expect(screen.getByText(/Filters · 1 of 2/)).toBeTruthy()
    for (const label of ['Favorites', 'Stereo', 'Focus', 'Trim', 'Offset', 'Gain', 'Recut']) {
      fireEvent.click(screen.getByLabelText(label))
    }
    fireEvent.change(screen.getByLabelText('Genre'), { target: { value: 'zzz' } })
    expect(screen.getByText('No matches. Try another title or artist.')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Genre'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'C major' } })
    fireEvent.change(screen.getByLabelText('BPM ±5'), { target: { value: '120' } })
    fireEvent.change(screen.getByLabelText('Maximum XLM'), { target: { value: '5' } })
    fireEvent.change(screen.getByLabelText('Search recordings'), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText('Musical pack'), { target: { value: '' } })
    for (const label of ['Favorites', 'Stereo', 'Focus', 'Trim', 'Offset', 'Gain', 'Recut']) {
      if ((screen.getByLabelText(label) as HTMLInputElement).checked) fireEvent.click(screen.getByLabelText(label))
    }
    fireEvent.change(screen.getByLabelText('Maximum XLM'), { target: { value: '' } })

    // Unavailable rows are preview-only; add and start actions.
    expect((screen.getAllByRole('button', { name: 'Preview only' })[0] as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getAllByRole('button', { name: 'Add to mix' })[0]!)
    expect(mocks.add).toHaveBeenCalledWith(rows[0])
    fireEvent.click(screen.getAllByRole('button', { name: 'New project' })[0]!)
    expect(mocks.start).toHaveBeenCalledWith(rows[0])
  })

  it('filters Maximum XLM using exact stroops (no float precision drift)', () => {
    const base = listing('exact') as Record<string, unknown>
    const exact = listing('exact', {
      title: 'Exact 1.15 XLM',
      grant: { ...(base.grant as Record<string, unknown>), minPrice: '11500000' },
    })
    render(
      <Catalog
        rows={[exact]}
        reload={mocks.reload}
        add={mocks.add}
        account="other"
        selected={[]}
        loading={false}
      />,
    )
    fireEvent.change(screen.getByLabelText('Maximum XLM'), { target: { value: '1.15' } })
    expect(screen.getByText('Exact 1.15 XLM')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Maximum XLM'), { target: { value: '1.1499999' } })
    expect(screen.queryByText('Exact 1.15 XLM')).toBeNull()
    fireEvent.change(screen.getByLabelText('Maximum XLM'), { target: { value: '1.15000001' } })
    expect(screen.getByText('Enter a valid XLM limit.')).toBeTruthy()
  })

  it('pages the catalog and changes the page size', async () => {
    const many = Array.from({ length: 12 }, (_, i) => listing('page-' + i, { title: 'Track ' + i }))
    render(
      <Catalog
        rows={many}
        reload={mocks.reload}
        add={mocks.add}
        start={mocks.start}
        account="me"
        selected={[]}
        loading={false}
      />,
    )
    await screen.findByText('Track 0')
    fireEvent.click(screen.getByLabelText('Next page'))
    expect(screen.getByText('Track 8')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Catalog recordings pagination page size'), { target: { value: '16' } })
    expect(screen.getByText('Track 0')).toBeTruthy()
  })

  it('shows selected, empty and load-error states and calls start', async () => {
    mocks.listFavorites.mockRejectedValueOnce(new Error('denied'))
    mocks.listCollections.mockResolvedValueOnce([])
    render(
      <Catalog
        rows={[]}
        reload={() => {}}
        add={() => {}}
        account="me"
        selected={[]}
        loading={false}
      />,
    )
    await screen.findByText('Could not load your saved recordings.')
    expect(screen.getByText('No recordings to show.')).toBeTruthy()

    cleanup()
    const selected = Array.from({ length: 16 }, (_, i) => listing('row-' + i))
    mocks.listFavorites.mockResolvedValueOnce([])
    mocks.listCollections.mockResolvedValueOnce([])
    render(
      <Catalog
        rows={[rows[0]!]}
        reload={() => {}}
        add={() => {}}
        start={() => {}}
        account="me"
        selected={[rows[0] as never, ...selected]}
        loading={false}
      />,
    )
    await screen.findByText('All 16 licenses are in use. Remove a recording to add another.')
    expect(screen.getByRole('button', { name: /In mix/ })).toBeTruthy()
  })
})

describe('MixLicense PublishRecording', () => {
  it('prepares audio, validates details, selects rights, inserts terms and submits', async () => {
    const { unmount } = render(
      <PublishRecording
        layout="page"
        submit={mocks.submit}
        action={<button type="submit">Sign and publish</button>}
        required={4}
        walletAccount="GACCOUNT"
        onConnectWallet={mocks.onConnectWallet}
      />,
      { wrapper: WalletProvider },
    )
    const dropzone = document.querySelector('.pub-dropzone')!
    fireEvent.dragOver(dropzone)
    expect(dropzone.getAttribute('data-drag')).toBe('true')
    fireEvent.dragLeave(dropzone)
    expect(dropzone.getAttribute('data-drag')).toBeNull()
    fireEvent.change(screen.getByLabelText('Choose recording'), { target: { files: [file()] } })
    await screen.findByRole('region', { name: 'Mastering deck' })
    expect(mocks.normalize).toHaveBeenCalled()
    expect(mocks.analyzeAudio).toHaveBeenCalled()
    expect(mocks.analyzeAudio.mock.calls[0]![0]).toEqual(new Int16Array([150, 350]))
    expect(mocks.levels).toHaveBeenCalled()
    expect(screen.getByText(/Local estimate · Original PCM preserved · Stereo/)).toBeTruthy()
    expect(screen.getByText(/128 BPM · 8B/)).toBeTruthy()
    expect(screen.getByLabelText('Recording levels').textContent).toContain('C major')

    // Transport events.
    const audio = screen.getByLabelText('Preview recording') as HTMLAudioElement
    vi.mocked(HTMLMediaElement.prototype.play).mockRejectedValueOnce(new Error('blocked'))
    fireEvent.click(screen.getByRole('button', { name: 'Play preview' }))
    await act(async () => {})
    fireEvent.play(audio)
    expect(screen.getByRole('button', { name: 'Pause preview' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Seek preview'), { target: { value: '1.5' } })
    fireEvent.timeUpdate(audio)
    fireEvent.ended(audio)
    expect(screen.getByRole('button', { name: 'Play preview' })).toBeTruthy()
    fireEvent.pause(audio)

    // Details validation.
    fireEvent.click(screen.getByRole('button', { name: 'Continue to details' }))
    expect(screen.getByText('Release details & pricing')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Continue to rights & terms' }))
    expect(screen.getByRole('alert').textContent).toContain('Enter an artist or credit name.')
    fireEvent.change(screen.getByLabelText('Artist'), { target: { value: 'Mira' } })
    fireEvent.change(screen.getByLabelText(/Price in Testnet XLM/), { target: { value: '0' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue to rights & terms' }))
    expect(screen.getByRole('alert').textContent).toContain('Enter a price greater than 0 XLM.')
    fireEvent.change(screen.getByLabelText(/Price in Testnet XLM/), { target: { value: '3.5' } })
    fireEvent.change(document.querySelector('input[name="end"]')!, { target: { value: '2000-01-01' } })
    fireEvent.click(screen.getByRole('button', { name: 'Continue to rights & terms' }))
    expect(screen.getByRole('alert').textContent).toContain('Choose a future end date (UTC).')
    fireEvent.click(screen.getByText('+90d'))
    fireEvent.click(screen.getByText('+1 yr'))
    fireEvent.change(screen.getByLabelText('Genre'), { target: { value: 'House' } })
    fireEvent.change(screen.getByLabelText('BPM'), { target: { value: '125' } })
    fireEvent.change(screen.getByLabelText('Key'), { target: { value: 'D minor' } })
    expect(screen.getAllByText(/House · 125 BPM · D minor/).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByText('Discovery details'))

    // Terms and submission.
    fireEvent.click(screen.getByRole('button', { name: 'Continue to rights & terms' }))
    expect(screen.getAllByText('Allowed edits').length).toBeGreaterThan(0)
    expect(screen.getByText(/Your arrangement uses/)).toBeTruthy()
    expect(screen.getByText(/Select the highlighted edits/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Allow all' }))
    expect((screen.getByLabelText(/Trim/) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect((screen.getByLabelText(/Trim/) as HTMLInputElement).checked).toBe(false)
    fireEvent.click(screen.getByLabelText(/Gain/))
    expect((screen.getByLabelText(/Gain/) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Insert standard terms' }))
    expect((screen.getByLabelText('Agreement for distribution and source handoff') as HTMLTextAreaElement).value).toContain(
      'Licensed for the selected campaign brief',
    )
    fireEvent.change(screen.getByLabelText('Agreement for distribution and source handoff'), {
      target: { value: 'Custom agreement' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Insert standard terms' }))
    expect((screen.getByLabelText('Agreement for distribution and source handoff') as HTMLTextAreaElement).value).toBe(
      'Custom agreement',
    )
    fireEvent.click(screen.getByLabelText(/I control this recording/))
    fireEvent.click(screen.getByRole('button', { name: 'Sign and publish' }))
    expect(mocks.submit).toHaveBeenCalledWith(expect.any(HTMLFormElement), expect.any(File))
    const submittedForm = mocks.submit.mock.calls[0]![0] as HTMLFormElement
    expect(new FormData(submittedForm).get('artist')).toBe('Mira')
    expect(new FormData(submittedForm).get('price')).toBe('3.5')
    expect(new FormData(submittedForm).get('genre')).toBe('House')

    // Stage navigation and back buttons.
    fireEvent.click(screen.getByRole('button', { name: 'Back to details' }))
    expect(screen.getByText('Release details & pricing')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Back to audio' }))
    expect(screen.getByRole('region', { name: 'Mastering deck' })).toBeTruthy()
    unmount()
    expect(URL.revokeObjectURL).toHaveBeenCalled()
  })

  it('analyzes right-only stereo material without changing the original PCM', async () => {
    const sourcePcm = new Int16Array([0, 1000, 0, -1000, 0, 2000, 0, -2000])
    const originalBytes = new Uint8Array(sourcePcm.buffer).slice()
    mocks.normalize.mockImplementationOnce(async () => ({
      wavBytes: new Uint8Array([9, 9]),
      pcmDigest: 'rec-stereo',
      channels: 2,
      frames: 4,
      converted: false,
      pcm: sourcePcm,
    }))
    render(
      <PublishRecording
        layout="page"
        submit={mocks.submit}
        action={<button type="submit">Publish</button>}
        walletAccount="GACCOUNT"
        onConnectWallet={mocks.onConnectWallet}
      />,
      { wrapper: WalletProvider },
    )
    fireEvent.change(screen.getByLabelText('Choose recording'), { target: { files: [file()] } })
    await screen.findByRole('region', { name: 'Mastering deck' })
    expect(mocks.analyzeAudio.mock.calls[0]![0]).toEqual(new Int16Array([1000, -1000, 2000, -2000]))
    expect(new Uint8Array(sourcePcm.buffer)).toEqual(originalBytes)
  })

  it('converts audio, reports failures, handles drops, originals and modal stages', async () => {
    // Conversion path.
    mocks.normalize.mockResolvedValueOnce({
      wavBytes: new Uint8Array([9, 9]),
      pcmDigest: 'rec-conv',
      channels: 2,
      frames: 96000,
      converted: true,
      pcm: new Int16Array([100, 200, 300, 400]),
    })
    render(
      <PublishRecording
        layout="page"
        submit={mocks.submit}
        action={<button type="submit">Publish</button>}
        walletAccount="GACCOUNT"
      />,
      { wrapper: WalletProvider },
    )
    const dropzone = document.querySelector('.pub-dropzone')!
    const dropped = file('converted.mp3')
    fireEvent.drop(dropzone, { dataTransfer: { files: [dropped] } })
    await screen.findByRole('region', { name: 'Mastering deck' })
    expect(mocks.normalize).toHaveBeenCalledWith(dropped)
    expect(screen.getByText('Converted stereo')).toBeTruthy()
    expect(screen.getByText(/Converted to stereo PCM16/)).toBeTruthy()

    // Conversion failure message.
    cleanup()
    mocks.importRecording.mockRejectedValueOnce(new Error('bad'))
    mocks.normalize.mockRejectedValueOnce(new Error('Cannot decode'))
    render(<PublishRecording submit={mocks.submit} action={<button type="submit">Publish</button>} />)
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file()] } })
    await screen.findByText('Cannot decode')

    // Non-Error conversion failure uses generic copy.
    cleanup()
    mocks.importRecording.mockRejectedValueOnce(new Error('bad'))
    mocks.normalize.mockRejectedValueOnce('bad')
    render(<PublishRecording submit={mocks.submit} action={<button type="submit">Publish</button>} />)
    fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file()] } })
    await screen.findByText('Check the audio format and length.')

    // Original recording input and no wallet connect CTA.
    cleanup()
    render(
      <PublishRecording
        layout="page"
        original={file('original.wav')}
        submit={mocks.submit}
        action={<button type="submit">Publish</button>}
        onConnectWallet={mocks.onConnectWallet}
      />,
      { wrapper: WalletProvider },
    )
    expect(screen.getByText('Using original recording from Studio mix')).toBeTruthy()
    await screen.findByRole('region', { name: 'Mastering deck' })
    expect(screen.getByText('Payout wallet')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    expect(mocks.onConnectWallet).toHaveBeenCalled()

    // Modal layout with external stage controls.
    cleanup()
    render(
      <PublishRecording
        layout="modal"
        stage="details"
        onStageChange={mocks.onStageChange}
        submit={mocks.submit}
        action={<button type="submit">Publish</button>}
        original={file('original.wav')}
      />,
      { wrapper: WalletProvider },
    )
    expect(screen.getByLabelText('Publishing progress')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Audio' }))
    expect(mocks.onStageChange).toHaveBeenCalledWith('audio')
    expect(screen.getByText('Release details & pricing')).toBeTruthy()
  })

  it('rejects invalid XLM decimals and scientific notation before advancing to terms', () => {
    render(
      <PublishRecording
        layout="modal"
        stage="details"
        onStageChange={mocks.onStageChange}
        submit={mocks.submit}
        action={<button type="submit">Publish</button>}
        original={file('original.wav')}
      />,
      { wrapper: WalletProvider },
    )
    fireEvent.change(screen.getByLabelText('Artist'), { target: { value: 'Mira' } })
    fireEvent.change(document.querySelector('input[name="end"]')!, { target: { value: '2035-01-01' } })

    fireEvent.change(screen.getByLabelText(/Price in Testnet XLM/), { target: { value: '1.12345678' } })
    fireEvent.click(screen.getByRole('button', { name: /Continue to rights/ }))
    expect(screen.getByRole('alert').textContent).toContain('seven decimal')
    expect(mocks.onStageChange).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Price in Testnet XLM/), { target: { value: '1e-5' } })
    fireEvent.click(screen.getByRole('button', { name: /Continue to rights/ }))
    expect(screen.getByRole('alert').textContent).toContain('seven decimal')
    expect(mocks.onStageChange).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Price in Testnet XLM/), { target: { value: '1.15' } })
    fireEvent.click(screen.getByRole('button', { name: /Continue to rights/ }))
    expect(mocks.onStageChange).toHaveBeenCalledWith('terms')
  })
})
