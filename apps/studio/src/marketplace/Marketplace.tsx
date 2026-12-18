import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PayoutWallet } from '@stemproof/stellar'
import {
  ActionDialog,
  IconPause,
  IconPlay,
  IconPlus,
  IconTrash,
  Instrument,
  ListRowsSkeleton,
  SleevePrint,
  StatusBadge,
  StudioHeading,
  formatAudioTime,
} from '@stemproof/ui'
import {
  MUSICAL_KEYS,
  camelotForKey,
  isSelfOwned,
  issue,
  labels,
  list,
  parts,
  searchStems,
  type Stem,
  type StemFilter,
} from '../catalog/api'
import { formatXlm, parseXlm } from '../orders/money'
import {
  createCollection,
  deleteCollection,
  listCollections,
  listFavorites,
  toggleFavorite,
  toggleStemInCollection,
  type StemCollection,
} from './favorites'
import { MusicianProfile } from './MusicianProfile'
import { useAudition } from './useAudition'

const PERMISSION_FILTERS = [
  { bit: 4, label: 'Trim' },
  { bit: 8, label: 'Offset' },
  { bit: 16, label: 'Gain' },
  { bit: 32, label: 'Mute' },
  { bit: 64, label: 'Recut' },
] as const

const BASE_GENRES = ['Electronic', 'Lo-Fi', 'Synthwave', 'House', 'Hip-Hop', 'Ambient']

type ViewTab = 'all' | 'favorites' | 'collections'

interface MarketplaceProps {
  wallet: PayoutWallet | undefined
  onAddToStudio: (stem: Stem) => void
}

export function Marketplace({ wallet, onAddToStudio }: MarketplaceProps) {
  const audition = useAudition()

  const [view, setView] = useState<ViewTab>('all')
  const [slotFilter, setSlotFilter] = useState<number | undefined>(undefined)
  const [genreFilter, setGenreFilter] = useState('')
  const [bpmMinInput, setBpmMinInput] = useState('')
  const [bpmMaxInput, setBpmMaxInput] = useState('')
  const [keyFilter, setKeyFilter] = useState('')
  const [priceMaxInput, setPriceMaxInput] = useState('')
  const [requiredFlags, setRequiredFlags] = useState(0)
  const [queryInput, setQueryInput] = useState('')

  const [stems, setStems] = useState<Stem[]>([])
  const [allGenres, setAllGenres] = useState<string[]>(BASE_GENRES)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)

  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => new Set())
  const [collections, setCollections] = useState<StemCollection[]>([])
  const [activeCollectionId, setActiveCollectionId] = useState<string>('')
  const [newCollectionName, setNewCollectionName] = useState('')
  const [collectionError, setCollectionError] = useState('')
  const [inlineCollectionName, setInlineCollectionName] = useState<Record<string, string>>({})

  const profileTrigger = useRef<HTMLButtonElement>(null)
  const [profileWallet, setProfileWallet] = useState<string | null>(null)
  const requestSeq = useRef(0)

  // Load persisted favorites, collections, and baseline genre choices once
  useEffect(() => {
    let closed = false
    void Promise.all([listFavorites(), listCollections()])
      .then(([favs, cols]) => {
        if (closed) return
        setFavoriteIds(new Set(favs.map((f) => f.stemId)))
        setCollections(cols)
        if (cols.length && !activeCollectionId) {
          setActiveCollectionId(cols[0]!.id)
        }
      })
      .catch(() => {})

    void list()
      .then((catalogRows) => {
        if (closed) return
        const merged = Array.from(
          new Set([
            ...BASE_GENRES,
            ...catalogRows.map((s) => s.genre).filter((g): g is string => Boolean(g && g.trim())),
          ]),
        )
        setAllGenres(merged)
      })
      .catch(() => {})

    return () => {
      closed = true
    }
  }, [])

  const filterState = useMemo<StemFilter>(() => {
    const filter: StemFilter = {}
    if (slotFilter !== undefined) filter.slot = slotFilter
    if (genreFilter) filter.genre = genreFilter
    const minBpm = Number(bpmMinInput)
    if (bpmMinInput.trim() && Number.isInteger(minBpm) && minBpm >= 40 && minBpm <= 240) {
      filter.bpmMin = minBpm
    }
    const maxBpm = Number(bpmMaxInput)
    if (bpmMaxInput.trim() && Number.isInteger(maxBpm) && maxBpm >= 40 && maxBpm <= 240) {
      filter.bpmMax = maxBpm
    }
    if (filter.bpmMin !== undefined && filter.bpmMax !== undefined && filter.bpmMin > filter.bpmMax) {
      delete filter.bpmMax
    }
    if (keyFilter) filter.key = keyFilter
    if (priceMaxInput.trim()) {
      try {
        filter.priceMax = parseXlm(priceMaxInput.trim()).toString()
      } catch {
        /* Ignore incomplete numeric entry while typing */
      }
    }
    if (requiredFlags > 0) filter.flags = requiredFlags
    if (queryInput.trim()) filter.q = queryInput.trim()
    return filter
  }, [slotFilter, genreFilter, bpmMinInput, bpmMaxInput, keyFilter, priceMaxInput, requiredFlags, queryInput])

  const hasActiveFilters = useMemo(
    () =>
      slotFilter !== undefined ||
      Boolean(genreFilter) ||
      Boolean(bpmMinInput.trim()) ||
      Boolean(bpmMaxInput.trim()) ||
      Boolean(keyFilter) ||
      Boolean(priceMaxInput.trim()) ||
      requiredFlags > 0 ||
      Boolean(queryInput.trim()),
    [slotFilter, genreFilter, bpmMinInput, bpmMaxInput, keyFilter, priceMaxInput, requiredFlags, queryInput],
  )

  useEffect(() => {
    let closed = false
    const seq = ++requestSeq.current
    const delayMs = queryInput || bpmMinInput || bpmMaxInput || priceMaxInput ? 120 : 0
    const timer = setTimeout(() => {
      setLoading(true)
      setError('')
      searchStems(filterState)
        .then((rows) => {
          if (!closed && requestSeq.current === seq) {
            setStems(rows)
            setLoading(false)
          }
        })
        .catch((err) => {
          if (!closed && requestSeq.current === seq) {
            setError(issue(err))
            setLoading(false)
          }
        })
    }, delayMs)

    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [filterState, reloadToken, queryInput, bpmMinInput, bpmMaxInput, priceMaxInput])

  const selectedCollection = useMemo(
    () => collections.find((c) => c.id === activeCollectionId) ?? collections[0] ?? null,
    [collections, activeCollectionId],
  )

  const visibleStems = useMemo(() => {
    if (view === 'favorites') {
      return stems.filter((s) => favoriteIds.has(s.id))
    }
    if (view === 'collections') {
      if (!selectedCollection) return []
      const idSet = new Set(selectedCollection.stemIds)
      return stems.filter((s) => idSet.has(s.id))
    }
    return stems
  }, [view, stems, favoriteIds, selectedCollection])

  const resetFilters = useCallback(() => {
    setSlotFilter(undefined)
    setGenreFilter('')
    setBpmMinInput('')
    setBpmMaxInput('')
    setKeyFilter('')
    setPriceMaxInput('')
    setRequiredFlags(0)
    setQueryInput('')
  }, [])

  const handleToggleFavorite = useCallback((stemId: string) => {
    void toggleFavorite(stemId).then((saved) => {
      setFavoriteIds((prev) => {
        const next = new Set(prev)
        if (saved) next.add(stemId)
        else next.delete(stemId)
        return next
      })
    })
  }, [])

  const handleCreateCollection = useCallback(
    async (name: string, initialStemId?: string) => {
      setCollectionError('')
      try {
        const created = await createCollection(name, initialStemId ? [initialStemId] : [])
        const nextList = await listCollections()
        setCollections(nextList)
        setActiveCollectionId(created.id)
        if (!initialStemId) setNewCollectionName('')
        else {
          setInlineCollectionName((prev) => ({ ...prev, [initialStemId]: '' }))
        }
      } catch (err) {
        setCollectionError(issue(err))
      }
    },
    [],
  )

  const handleToggleStemCollection = useCallback(async (collectionId: string, stemId: string) => {
    const updated = await toggleStemInCollection(collectionId, stemId)
    setCollections((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
  }, [])

  const handleDeleteCollection = useCallback(
    async (collectionId: string) => {
      await deleteCollection(collectionId)
      const nextList = await listCollections()
      setCollections(nextList)
      if (activeCollectionId === collectionId) {
        setActiveCollectionId(nextList[0]?.id ?? '')
      }
    },
    [activeCollectionId],
  )

  return (
    <div className="mp-page">
      <StudioHeading
        title="Music marketplace"
        actions={
          <div className="mp-view-tabs" role="tablist" aria-label="Marketplace view">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'all'}
              className={'fc-btn fc-btn-sm ' + (view === 'all' ? 'fc-btn-primary' : 'fc-btn-secondary')}
              onClick={() => setView('all')}
            >
              All stems
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'favorites'}
              className={'fc-btn fc-btn-sm ' + (view === 'favorites' ? 'fc-btn-primary' : 'fc-btn-secondary')}
              onClick={() => setView('favorites')}
            >
              Favorites ({favoriteIds.size})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'collections'}
              className={'fc-btn fc-btn-sm ' + (view === 'collections' ? 'fc-btn-primary' : 'fc-btn-secondary')}
              onClick={() => setView('collections')}
            >
              Collections ({collections.length})
            </button>
          </div>
        }
      >
        <p>Filter recordings by tempo, key, price and permissions, audition inline, and send stems straight to Studio.</p>
      </StudioHeading>

      <section className="fc-band mp-filters" aria-label="Filter stems">
        <div className="mp-filter-top">
          <div className="mp-slot-pills" role="group" aria-label="Instrument">
            <button
              type="button"
              className={'fc-btn fc-btn-sm ' + (slotFilter === undefined ? 'fc-btn-primary' : 'fc-btn-secondary')}
              aria-pressed={slotFilter === undefined}
              onClick={() => setSlotFilter(undefined)}
            >
              All instruments
            </button>
            {parts.map((label, idx) => (
              <button
                key={label}
                type="button"
                className={'fc-btn fc-btn-sm ' + (slotFilter === idx ? 'fc-btn-primary' : 'fc-btn-secondary')}
                aria-pressed={slotFilter === idx}
                onClick={() => setSlotFilter(slotFilter === idx ? undefined : idx)}
              >
                <Instrument index={idx} />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <div className="mp-search-wrap">
            <input
              type="search"
              className="sp-input"
              aria-label="Search stems"
              placeholder="Search title, artist, or tag"
              value={queryInput}
              onChange={(e) => setQueryInput(e.target.value)}
            />
          </div>
        </div>

        <div className="mp-filter-grid">
          <label className="mp-field">
            <span>Genre</span>
            <select aria-label="Genre" value={genreFilter} onChange={(e) => setGenreFilter(e.target.value)}>
              <option value="">All genres</option>
              {allGenres.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </select>
          </label>

          <label className="mp-field">
            <span>Min BPM</span>
            <input
              type="number"
              min={40}
              max={240}
              inputMode="numeric"
              aria-label="Min BPM"
              placeholder="40"
              value={bpmMinInput}
              onChange={(e) => setBpmMinInput(e.target.value)}
            />
          </label>

          <label className="mp-field">
            <span>Max BPM</span>
            <input
              type="number"
              min={40}
              max={240}
              inputMode="numeric"
              aria-label="Max BPM"
              placeholder="240"
              value={bpmMaxInput}
              onChange={(e) => setBpmMaxInput(e.target.value)}
            />
          </label>

          <label className="mp-field">
            <span>Musical key</span>
            <select aria-label="Musical key" value={keyFilter} onChange={(e) => setKeyFilter(e.target.value)}>
              <option value="">Any key</option>
              {MUSICAL_KEYS.map((k) => (
                <option key={k.canonical} value={k.canonical}>
                  {k.canonical} ({k.camelot})
                </option>
              ))}
            </select>
          </label>

          <label className="mp-field">
            <span>Max XLM</span>
            <input
              type="text"
              inputMode="decimal"
              aria-label="Max price (XLM)"
              placeholder="Any"
              value={priceMaxInput}
              onChange={(e) => setPriceMaxInput(e.target.value)}
            />
          </label>
        </div>

        <div className="mp-filter-bottom">
          <fieldset className="mp-perm-filter">
            <legend>Required permissions</legend>
            {PERMISSION_FILTERS.map((perm) => (
              <label key={perm.bit} className="mp-perm-check">
                <input
                  type="checkbox"
                  checked={Boolean(requiredFlags & perm.bit)}
                  onChange={() => setRequiredFlags((f) => f ^ perm.bit)}
                />
                <span>{perm.label}</span>
              </label>
            ))}
          </fieldset>

          <div className="mp-filter-summary">
            <span role="status" className="sp-field-hint">
              {loading
                ? 'Loading stems…'
                : `${visibleStems.length} ${visibleStems.length === 1 ? 'stem' : 'stems'} matching`}
            </span>
            {hasActiveFilters && (
              <button type="button" className="fc-btn fc-btn-ghost fc-btn-sm" onClick={resetFilters}>
                Clear filters
              </button>
            )}
          </div>
        </div>
      </section>

      {view === 'collections' && (
        <section className="fc-band mp-collections-bar" aria-label="Stem collections">
          <form
            className="mp-collection-create"
            onSubmit={(e) => {
              e.preventDefault()
              if (newCollectionName.trim()) void handleCreateCollection(newCollectionName)
            }}
          >
            <input
              type="text"
              className="sp-input"
              maxLength={60}
              aria-label="New collection name"
              placeholder="New collection name (e.g. Spring Campaign)"
              value={newCollectionName}
              onChange={(e) => {
                setCollectionError('')
                setNewCollectionName(e.target.value)
              }}
            />
            <button
              type="submit"
              className="fc-btn fc-btn-secondary fc-btn-sm"
              disabled={!newCollectionName.trim()}
            >
              <IconPlus size={14} />
              <span>Create collection</span>
            </button>
          </form>
          {collectionError && <p role="alert">{collectionError}</p>}

          {collections.length > 0 && (
            <div className="mp-collection-pills">
              {collections.map((col) => (
                <div key={col.id} className="mp-collection-pill-group">
                  <button
                    type="button"
                    className={
                      'fc-btn fc-btn-sm ' +
                      (selectedCollection?.id === col.id ? 'fc-btn-primary' : 'fc-btn-secondary')
                    }
                    onClick={() => setActiveCollectionId(col.id)}
                  >
                    {col.name} ({col.stemIds.length})
                  </button>
                  <button
                    type="button"
                    className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                    aria-label={`Delete collection ${col.name}`}
                    onClick={() => void handleDeleteCollection(col.id)}
                  >
                    <IconTrash size={14} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {audition.error && (
        <div className="fc-band">
          <p role="alert">{audition.error}</p>
        </div>
      )}

      {error && (
        <div className="fc-band mp-error-band">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="fc-btn fc-btn-secondary fc-btn-sm"
            onClick={() => setReloadToken((n) => n + 1)}
          >
            Reload marketplace
          </button>
        </div>
      )}

      {loading && (
        <div className="fc-band">
          <ListRowsSkeleton rows={4} label="Loading marketplace stems…" />
        </div>
      )}

      {!loading && !error && visibleStems.length === 0 && (
        <section className="fc-band mp-empty">
          <h2>
            {view === 'favorites'
              ? 'No saved favorite stems match'
              : view === 'collections'
                ? selectedCollection
                  ? `No stems in "${selectedCollection.name}" match`
                  : 'Create a collection to organize stems'
                : 'No stems match these filters'}
          </h2>
          <p className="sp-field-hint">
            {view === 'all'
              ? 'Broaden your BPM range, musical key, or permission requirements to see available recordings.'
              : view === 'favorites'
                ? 'Click Save on any stem card in All stems to keep it ready here.'
                : 'Create a named collection above or click Collect on any stem card.'}
          </p>
          <div className="sg-row">
            {hasActiveFilters && (
              <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={resetFilters}>
                Reset filters
              </button>
            )}
            {view !== 'all' && (
              <button type="button" className="fc-btn fc-btn-primary fc-btn-sm" onClick={() => setView('all')}>
                Browse all stems
              </button>
            )}
          </div>
        </section>
      )}

      {!loading && !error && visibleStems.length > 0 && (
        <div className="mp-grid">
          {visibleStems.map((stem) => {
            const self = isSelfOwned(stem, wallet?.account)
            const priceLabel = self ? '0 XLM (Your stem)' : `${formatXlm(stem.grant.minPrice)} XLM`
            const isActive = audition.activeId === stem.id
            const isPlaying = isActive && audition.playing
            const isLoadingAudio = audition.loadingId === stem.id
            const saved = favoriteIds.has(stem.id)
            const camelot = camelotForKey(stem.musicalKey)
            const durationSec = stem.durationSeconds ?? Number((stem.frames / 48000).toFixed(1))
            const lockedLabels = labels.filter((_, idx) => !(stem.grant.allowedFlags & (1 << idx)))
            const progressPct =
              isActive && (audition.duration || durationSec) > 0
                ? Math.min(100, Math.round((audition.currentTime / (audition.duration || durationSec)) * 100))
                : 0
            const memberCount = collections.filter((c) => c.stemIds.includes(stem.id)).length

            return (
              <article key={stem.id} className="fc-band mp-card">
                <div className="mp-card-head">
                  <div className="mp-card-sleeve-wrap">
                    <SleevePrint id={stem.grant.source} />
                    <button
                      type="button"
                      className="fc-btn fc-btn-primary fc-btn-icon mp-play-btn"
                      aria-label={isPlaying ? `Pause ${stem.title}` : `Play ${stem.title}`}
                      aria-pressed={isPlaying}
                      onClick={() => audition.toggle(stem)}
                    >
                      {isPlaying ? <IconPause size={15} /> : <IconPlay size={15} />}
                    </button>
                  </div>

                  <div className="mp-card-heading">
                    <div className="mp-card-title-row">
                      <h3>{stem.title}</h3>
                      <span className="mp-slot-pill">
                        <Instrument index={stem.grant.slot} />
                        <span>{parts[stem.grant.slot]}</span>
                      </span>
                    </div>
                    <div className="mp-card-artist-row">
                      <button
                        type="button"
                        className="mp-artist-link"
                        onClick={(event) => {
                          profileTrigger.current = event.currentTarget
                          setProfileWallet(stem.grant.payee)
                        }}
                      >
                        {stem.artistName}
                      </button>
                      <span className="sp-mono mp-wallet-short">
                        {stem.grant.payee.slice(0, 5)}…{stem.grant.payee.slice(-4)}
                      </span>
                    </div>
                  </div>

                  <div className="mp-card-price">
                    <strong className={self ? 'sg-self-price' : undefined}>{priceLabel}</strong>
                    <span className="mp-duration">{durationSec.toFixed(1)}s</span>
                  </div>
                </div>

                <div className="mp-card-specs">
                  <span>{stem.genre ?? 'Electronic'}</span>
                  {stem.bpm ? <span>{stem.bpm} BPM</span> : <span>BPM unset</span>}
                  {stem.musicalKey ? (
                    <span>
                      {stem.musicalKey}
                      {camelot ? ` · ${camelot}` : ''}
                    </span>
                  ) : (
                    <span>Key unset</span>
                  )}
                </div>

                <div className="mp-card-badges">
                  {lockedLabels.length === 0 ? (
                    <StatusBadge tone="pass">All edits allowed</StatusBadge>
                  ) : (
                    lockedLabels.map((name) => (
                      <StatusBadge key={name} tone="warn">
                        {name} locked
                      </StatusBadge>
                    ))
                  )}
                  {(stem.grant.allowedFlags & 64) !== 0 && lockedLabels.length > 0 && (
                    <StatusBadge tone="neutral">Recut allowed</StatusBadge>
                  )}
                </div>

                {stem.tags && stem.tags.length > 0 && (
                  <div className="mp-card-tags">
                    {stem.tags.map((tag) => (
                      <span key={tag} className="mp-tag">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                {isActive && (
                  <div className="mp-audition-bar" role="status">
                    <div className="mp-audition-track" aria-hidden="true">
                      <span className="mp-audition-fill" style={{ width: `${progressPct}%` }} />
                    </div>
                    <span className="sp-mono">
                      {isLoadingAudio
                        ? 'Loading preview…'
                        : `${formatAudioTime(audition.currentTime)} / ${formatAudioTime(audition.duration || durationSec)}`}
                    </span>
                  </div>
                )}

                <div className="mp-card-actions">
                  <button
                    type="button"
                    className="fc-btn fc-btn-secondary fc-btn-sm"
                    aria-pressed={saved}
                    onClick={() => handleToggleFavorite(stem.id)}
                  >
                    {saved ? 'Saved' : 'Save'}
                  </button>

                  <ActionDialog
                    label={memberCount > 0 ? `Collect (${memberCount})` : 'Collect'}
                    title={`Save "${stem.title}" to collection`}
                    description="Group stems locally in this browser for upcoming mixes."
                  >
                    <div className="mp-collect-dialog">
                      {collections.length === 0 ? (
                        <p className="sp-field-hint">No collections yet. Create one below.</p>
                      ) : (
                        <ul className="mp-collect-list">
                          {collections.map((col) => {
                            const checked = col.stemIds.includes(stem.id)
                            return (
                              <li key={col.id}>
                                <label className="mp-perm-check">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => void handleToggleStemCollection(col.id, stem.id)}
                                  />
                                  <span>
                                    {col.name} ({col.stemIds.length})
                                  </span>
                                </label>
                              </li>
                            )
                          })}
                        </ul>
                      )}

                      <form
                        className="mp-collection-create"
                        onSubmit={(e) => {
                          e.preventDefault()
                          const draft = inlineCollectionName[stem.id] ?? ''
                          if (draft.trim()) void handleCreateCollection(draft, stem.id)
                        }}
                      >
                        <input
                          type="text"
                          className="sp-input"
                          maxLength={60}
                          aria-label={`New collection for ${stem.title}`}
                          placeholder="New collection name"
                          value={inlineCollectionName[stem.id] ?? ''}
                          onChange={(e) => {
                            setCollectionError('')
                            setInlineCollectionName((prev) => ({ ...prev, [stem.id]: e.target.value }))
                          }}
                        />
                        <button
                          type="submit"
                          className="fc-btn fc-btn-primary fc-btn-sm"
                          disabled={!(inlineCollectionName[stem.id] ?? '').trim()}
                        >
                          Add
                        </button>
                      </form>
                      {collectionError && <p role="alert">{collectionError}</p>}
                    </div>
                  </ActionDialog>

                  <button
                    type="button"
                    className="fc-btn fc-btn-primary fc-btn-sm mp-add-studio-btn"
                    onClick={() => onAddToStudio(stem)}
                  >
                    Add to Studio
                  </button>
                </div>
              </article>
            )
          })}
        </div>
      )}

      <MusicianProfile
        trigger={profileTrigger}
        wallet={profileWallet}
        viewerWallet={wallet?.account}
        favoriteIds={favoriteIds}
        audition={audition}
        onClose={() => setProfileWallet(null)}
        onToggleFavorite={handleToggleFavorite}
        onAddToStudio={onAddToStudio}
      />
    </div>
  )
}
