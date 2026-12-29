import { RecordingCover } from '../catalog/RecordingCover'
import { useEffect, useState } from 'react'
import {
  Dialog,
  Fingerprint,
  IconCheck,
  IconClock,
  IconFavorite,
  IconPause,
  IconPlay,
  ListRowsSkeleton,
  Pagination,
  StatusBadge,
  formatAudioTime,
  formatUtcSeconds,
  usePagination,
} from '@stemproof/ui'
import {
  camelotForKey,
  request,
  isPreviewOnly,
  isSelfOwned,
  issue,
  type MusicianProfileData as Profile,
} from '../catalog/api'
import { assetSymbolFor } from '../catalog/rules'
import { formatAssetWithSymbol } from '../orders/money'
import type { AuditionController } from './useAudition'

import { type Listing as Stem, editRights, packName, validateListing } from '../catalog/arrangement'

type MusicianProfileData = Omit<Profile, 'stems'> & { stems: Stem[] }
async function getMusicianProfile(wallet: string): Promise<MusicianProfileData> {
  const profile = await request<MusicianProfileData>('musicians/' + encodeURIComponent(wallet), undefined, 'GET', '/api/v3/')
  profile.stems.forEach(validateListing)
  return profile
}

interface MusicianProfileProps {
  inStudio: readonly string[]
  trigger: React.RefObject<HTMLButtonElement | null>
  wallet: string | null
  viewerWallet?: string | undefined
  favoriteIds: ReadonlySet<string>
  audition: AuditionController
  onClose: () => void
  onToggleFavorite: (stemId: string) => void
  onAddToStudio: (stem: Stem) => void
}

export function MusicianProfile({
  trigger,
  inStudio,
  wallet,
  viewerWallet,
  favoriteIds,
  audition,
  onClose,
  onToggleFavorite,
  onAddToStudio,
}: MusicianProfileProps) {
  const [data, setData] = useState<MusicianProfileData | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [retryCount, setRetryCount] = useState(0)
  const stemsPage = usePagination(data?.stems ?? [], {
    defaultPageSize: 6,
    resetKey: wallet ?? '',
  })

  useEffect(() => {
    if (!wallet) {
      setData(null)
      setError('')
      setLoading(false)
      return
    }
    let closed = false
    setLoading(true)
    setError('')
    getMusicianProfile(wallet)
      .then((res) => {
        if (!closed) {
          setData(res)
          setLoading(false)
        }
      })
      .catch((err) => {
        if (!closed) {
          setError(issue(err))
          setLoading(false)
        }
      })
    return () => {
      closed = true
    }
  }, [wallet, retryCount])

  useEffect(() => {
    if (wallet && data && audition.activeId && !stemsPage.items.some(stem => stem.id === audition.activeId))
      audition.stop()
  }, [wallet, data, audition.activeId, audition.stop, stemsPage.items])

  return (
    <Dialog.Root
      open={Boolean(wallet)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="scrim" />
        <Dialog.Content
          className="inspector inspector-wide mp-profile-dialog"
          onCloseAutoFocus={(event) => {
            event.preventDefault()
            trigger.current?.focus({ preventScroll: true })
          }}
        >
          <div className="sp-modal-head">
            {data?.stems.length ? (
              <div className="mp-artist-stack" aria-hidden="true">
                {data.stems.slice(0, 3).reverse().map(stem => <RecordingCover key={stem.id} stem={stem} pack={packName(stem)} />)}
              </div>
            ) : null}
            <div>
              <Dialog.Title>{data ? data.profile.displayName : 'Musician profile'}</Dialog.Title>
              <Dialog.Description>
                {data
                  ? `${data.stats.activeCount} active ${data.stats.activeCount === 1 ? 'stem' : 'stems'}`
                  : 'Verified payout catalog and recordings.'}
              </Dialog.Description>
            </div>
            <Dialog.Close className="fc-btn fc-btn-secondary fc-btn-sm">Close</Dialog.Close>
          </div>

          {loading && <ListRowsSkeleton rows={3} label="Loading musician profile…" />}

          {!loading && error && (
            <div className="mp-profile-error">
              <p role="alert">{error}</p>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() => setRetryCount((n) => n + 1)}
              >
                Retry
              </button>
            </div>
          )}

          {!loading && data && (
            <div className="mp-profile-body">
              <div className="mp-profile-summary">
                {data.profile.bio && <p className="mp-profile-bio">{data.profile.bio}</p>}
                <div className="mp-profile-stats">
                  {data.stats.totalSalesCount > 0 ? (
                    <StatusBadge tone="pass">
                      {data.stats.totalSalesCount} verified {data.stats.totalSalesCount === 1 ? 'sale' : 'sales'}
                    </StatusBadge>
                  ) : (
                    <span className="mp-tag">0 verified sales</span>
                  )}
                  {data.profile.genres.map((genre) => (
                    <span key={genre} className="mp-tag">
                      {genre}
                    </span>
                  ))}
                </div>
                <div className="mp-profile-account">
                  <span>Payout wallet <Fingerprint label="Payout wallet" value={data.profile.wallet} /></span>
                  <a className="fc-btn fc-btn-secondary fc-btn-sm" href={'#dashboard?wallet=' + data.profile.wallet} onClick={onClose}>
                    View sales history
                  </a>
                </div>
              </div>

              <div className="mp-profile-catalog">
                <h3>Published stems</h3>
                {data.stems.length === 0 ? (
                  <p className="sp-field-hint">No active listings for this wallet right now.</p>
                ) : (
                  <ul className="mp-profile-list">
                    {stemsPage.items.map((stem) => {
                      const self = isSelfOwned(stem, viewerWallet)
                      const previewOnly = isPreviewOnly(stem)
                      const isActive = audition.activeId === stem.id
                      const isPlaying = isActive && audition.playing
                      const isLoading = audition.loadingId === stem.id
                      const saved = favoriteIds.has(stem.id)
                      const camelot = camelotForKey(stem.musicalKey)
                      const durationSec = stem.durationSeconds ?? Number((stem.frames / 48000).toFixed(1))

                      return (
                        <li key={stem.id} className="mp-profile-row">
                          <div className="mp-profile-row-main">
                            <RecordingCover stem={stem} pack={packName(stem)} />
                            <div className="mp-profile-row-info">
                              <div className="mp-card-title-row">
                                <strong>{stem.title}</strong>
                                <span className="mp-slot-pill">
                                  <span>{stem.channels === 2 ? 'Stereo' : 'Mono'}</span>
                                </span>
                              </div>
                              <div className="mp-card-specs">
                                {stem.genre && <span>{stem.genre}</span>}
                                {stem.bpm ? <span>{stem.bpm} BPM</span> : null}
                                {stem.musicalKey ? (
                                  <span>
                                    {stem.musicalKey}
                                    {camelot ? ` (${camelot})` : ''}
                                  </span>
                                ) : null}
                                <span>{durationSec.toFixed(1)}s</span>
                                <span className={self && !previewOnly ? 'sg-self-price' : undefined}>
                                  {previewOnly
                                    ? 'Not for sale'
                                    : self
                                      ? `0 ${assetSymbolFor(stem.grant)} (Your stem)`
                                      : formatAssetWithSymbol(stem.grant.minPrice, assetSymbolFor(stem.grant))}
                                </span>
                                {stem.grant.payeeMuxId != null && (
                                  <span className="sp-mono">W-routing {stem.grant.payeeMuxId}</span>
                                )}
                              </div>
                              <details className="mp-rights">
                                <summary>{previewOnly && <StatusBadge tone="warn">Preview only</StatusBadge>} {previewOnly ? 'Terms' : 'License terms'}</summary>
                                <div className="mp-terms-sheet">
                                  {previewOnly && (
                                    <p className="mp-terms-warn">
                                      Checkout requires permission to distribute the mix and hand off the source recording.
                                    </p>
                                  )}
                                  <p className="terms-copy">{stem.agreement}</p>
                                  <div className="mp-terms-group">
                                    <span className="mp-terms-label">Permitted edits</span>
                                    <div className="mp-terms-chips">
                                      {editRights.filter(([bit]) => stem.grant.allowedFlags & bit).map(([, label]) => (
                                        <span className="mp-terms-chip mp-terms-chip-pass" key={label}>
                                          <IconCheck size={10} />
                                          {label}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                  <div className="mp-terms-expiry">
                                    <IconClock size={12} />
                                    <span>Ends before {formatUtcSeconds(stem.grant.validUntil)}</span>
                                  </div>
                                </div>
                              </details>
                              {isActive && (
                                <p className="mp-audition-time" role="status">
                                  {isLoading
                                    ? 'Loading preview…'
                                    : `${formatAudioTime(audition.currentTime)} / ${formatAudioTime(audition.duration || durationSec)}`}
                                </p>
                              )}
                            </div>
                          </div>

                          <div className="mp-profile-row-actions">
                            <button
                              type="button"
                              className="fc-btn fc-btn-secondary fc-btn-sm"
                              aria-label={isPlaying ? `Pause ${stem.title}` : `Play ${stem.title}`}
                              aria-pressed={isPlaying}
                              onClick={() => audition.toggle(stem)}
                            >
                              {isPlaying ? <IconPause size={14} /> : <IconPlay size={14} />}
                              <span>{isPlaying ? 'Pause' : 'Play'}</span>
                            </button>
                            <button
                              type="button"
                              className="fc-btn fc-btn-ghost fc-btn-sm fc-btn-icon mp-favorite"
                              aria-label={saved ? 'Saved' : 'Save'} aria-pressed={saved}
                              onClick={() => onToggleFavorite(stem.id)}
                            >
                              <IconFavorite fill={saved ? 'currentColor' : 'none'} />
                            </button>
                            {!previewOnly && <button
                              type="button"
                              className="fc-btn fc-btn-primary fc-btn-sm"
                              onClick={() => {
                                onAddToStudio(stem)
                                onClose()
                              }}
                            >
                              {inStudio.includes(stem.id) ? 'In Studio' : 'Add to Studio'}
                            </button>}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                )}
                <Pagination
                  compact
                  page={stemsPage.page}
                  pageSize={stemsPage.pageSize}
                  totalItems={stemsPage.totalItems}
                  onPageChange={stemsPage.setPage}
                  pageSizeOptions={[6, 12, 24]}
                  onPageSizeChange={stemsPage.setPageSize}
                  label="Published stems pagination"
                  itemLabel={['stem', 'stems']}
                />
              </div>
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}
