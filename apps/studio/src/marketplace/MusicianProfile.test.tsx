// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  toggle: vi.fn(),
  stop: vi.fn(),
  onClose: vi.fn(),
  onToggleFavorite: vi.fn(),
  onAddToStudio: vi.fn(),
  activeId: 'missing-stem' as string | undefined,
}))

vi.mock('@stemproof/ui', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@stemproof/ui')>()
  const Dialog = {
    Root: ({ children, open, onOpenChange }: { children: React.ReactNode; open?: boolean; onOpenChange?: (open: boolean) => void }) => (
      <>
        {open ? children : null}
        {onOpenChange && (
          <button type="button" onClick={() => onOpenChange(false)}>
            Dismiss profile
          </button>
        )}
      </>
    ),
    Portal: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Overlay: () => null,
    Content: ({ children, onCloseAutoFocus: _ignore, ...props }: { children: React.ReactNode; onCloseAutoFocus?: unknown } & Record<string, unknown>) => (
      <div role="dialog" {...(props as object)}>{children}</div>
    ),
    Title: ({ children }: { children: React.ReactNode }) => <h2>{children}</h2>,
    Description: ({ children }: { children: React.ReactNode }) => <p>{children}</p>,
    Close: ({ children, ...props }: { children: React.ReactNode } & Record<string, unknown>) => (
      <button type="button" {...(props as object)}>{children}</button>
    ),
  }
  return { ...actual, Dialog, RecordingCover: () => <span>Cover</span> }
})
vi.mock('../catalog/RecordingCover', () => ({ RecordingCover: () => <span>Cover</span> }))
vi.mock('../catalog/api', () => ({
  request: mocks.request,
  camelotForKey: () => '8B',
  isPreviewOnly: (stem: { id: string }) => stem.id === 'stem-1',
  isSelfOwned: () => false,
  issue: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}))
vi.mock('../catalog/arrangement', () => ({
  editRights: [[4, 'Offset'], [8, 'Gain']],
  packName: () => undefined,
  validateListing: vi.fn(),
}))

import { MusicianProfile } from './MusicianProfile'

const stem = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  title: id === 'stem-1' ? 'Warm Drums' : 'Bright Keys',
  artistName: 'Mira',
  channels: id === 'stem-1' ? 1 : 2,
  genre: 'Electronic',
  bpm: 110,
  musicalKey: 'C major',
  frames: 96000,
  durationSeconds: 2,
  agreement: 'Terms',
  grant: {
    minPrice: '10000000',
    allowedFlags: 28,
    validUntil: '2100000000',
    slot: 0,
    source: 'source',
    payee: 'payee',
  },
  ...overrides,
})

const profile = {
  profile: { wallet: 'GPAYEE', displayName: 'Mira', bio: 'Producer', genres: ['Electronic'], updatedAt: null },
  stems: [stem('stem-1'), stem('stem-2', { grant: { minPrice: '20000000', allowedFlags: 28, validUntil: '2100000000', slot: 1, source: 'source-2', payee: 'payee' } })],
  stats: { activeCount: 2, totalSalesCount: 1 },
}

function renderProfile() {
  return render(
    <MusicianProfile
      inStudio={[]}
      trigger={{ current: null }}
      wallet="GPAYEE"
      viewerWallet="GVIEWER"
      favoriteIds={new Set(['stem-1'])}
      audition={{ activeId: mocks.activeId, playing: false, loadingId: undefined, currentTime: 0, duration: 0, error: '', toggle: mocks.toggle, stop: mocks.stop } as never}
      onClose={mocks.onClose}
      onToggleFavorite={mocks.onToggleFavorite}
      onAddToStudio={mocks.onAddToStudio}
    />,
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.activeId = 'missing-stem'
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('MusicianProfile', () => {
  it('retries failed loads and stops an audition outside the visible page', async () => {
    mocks.request.mockRejectedValueOnce(new Error('Catalog offline')).mockResolvedValueOnce(profile)
    renderProfile()
    await screen.findByText('Catalog offline')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByText('Mira', { selector: 'h2' })
    expect(mocks.request).toHaveBeenCalledTimes(2)
    expect(screen.getByText('1 verified sale')).toBeTruthy()
    expect(screen.getByText('2 active stems')).toBeTruthy()
    expect(screen.getByText('Warm Drums')).toBeTruthy()
    await waitFor(() => expect(mocks.stop).toHaveBeenCalled())
  })

  it('plays, saves, adds to Studio, closes and shows license terms', async () => {
    mocks.activeId = 'stem-2'
    mocks.request.mockResolvedValue(profile)
    renderProfile()
    await screen.findByText('Warm Drums')
    expect(screen.getByText('Not for sale')).toBeTruthy()
    expect(screen.getByText('2 XLM')).toBeTruthy()
    expect(screen.getByText('Stereo')).toBeTruthy()
    expect(screen.getAllByText('110 BPM')).toHaveLength(2)
    expect(screen.getAllByText('C major (8B)')).toHaveLength(2)
    expect(screen.getAllByText('Offset')).toHaveLength(2)
    const play = screen.getByRole('button', { name: 'Play Warm Drums' })
    fireEvent.click(play)
    expect(mocks.toggle).toHaveBeenCalledWith(profile.stems[0])
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(mocks.onToggleFavorite).toHaveBeenCalledWith('stem-2')
    fireEvent.click(screen.getByRole('button', { name: 'Add to Studio' }))
    expect(mocks.onAddToStudio).toHaveBeenCalledWith(profile.stems[1])
    expect(mocks.onClose).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss profile' }))
    expect(mocks.onClose).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole('button', { name: /Add to Studio/ })).toBeTruthy()
  })

  it('formats USDC listing prices with USDC and displays W-routing ID when present', async () => {
    mocks.request.mockResolvedValueOnce({
      ...profile,
      stems: [
        stem('stem-2', {
          grant: {
            minPrice: '25000000',
            allowedFlags: 28,
            validUntil: '2100000000',
            slot: 0,
            source: 'source-2',
            payee: 'GPAYEE',
            asset: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
            payeeMuxId: '70001',
          },
        }),
      ],
    })
    renderProfile()
    expect(await screen.findByText('2.5 USDC')).toBeTruthy()
    expect(screen.getByText('W-routing 70001')).toBeTruthy()
    expect(screen.queryByText('2.5 XLM')).toBeNull()
  })
})
