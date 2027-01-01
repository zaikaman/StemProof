import { type ViewTab, MARKETPLACE_STATE_KEY, MARKETPLACE_SCROLL_KEY, MARKETPLACE_PAGE_SIZES, type SavedMarketplace, readMarketplaceState, saveMarketplaceScroll } from './marketplaceState'
import { ReportRecording } from '../catalog/ReportRecording'
import { RecordingCover } from '../catalog/RecordingCover'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PayoutWallet } from '@stemproof/stellar'
import {
  Select,
  ActionDialog,
  IconFavorite,
  IconSliders,
  Wave,
  ViewTabs,
  IconPause,
  IconPlay,
  IconPlus,
  IconTrash,
  ListRowsSkeleton,
  Pagination,
  StatusBadge,
  StudioHeading,
  formatAudioTime,
  paginateItems,
} from '@stemproof/ui'
import {
  MUSICAL_KEYS,
  camelotForKey,
  isPreviewOnly,
  isSelfOwned,
  issue,
  type StemFilter,
} from '../catalog/api'
import { musicianAddress, assetSymbolFor } from '../catalog/rules'
import { formatAssetWithSymbol, parseAssetAmount, type AssetSymbol } from '../orders/money'
import {
  createCollection,
  deleteCollection,
  listCollections,
  listFavorites,
  toggleFavorite,
  toggleStemInCollection,
  type StemCollection,
} from './favorites'
import { listings, packName, editRights, type Listing as Stem } from '../catalog/arrangement'
import { MusicianProfile } from './MusicianProfile'
import { useAudition } from './useAudition'
import './discovery.css'

const PERMISSION_FILTERS = editRights.map(([bit, label]) => ({ bit, label }))

function searchStems(filter: StemFilter, force = false) {
  const query = new URLSearchParams({ checkout: '1' })
  for (const [key, value] of Object.entries(filter)) query.set(key, String(value))
  return listings(query.toString(), force)
}

const BASE_GENRES = ['Electronic', 'Lo-Fi', 'Synthwave', 'House', 'Hip-Hop', 'Ambient']

interface MarketplaceProps {
  projectName: string
  inStudio: readonly string[]
  wallet: PayoutWallet | undefined
  browsing: boolean
}

export function Marketplace({ projectName, inStudio, wallet, browsing }: MarketplaceProps) {
  const initial = useRef<SavedMarketplace | undefined>(undefined)
  if (!initial.current) initial.current = readMarketplaceState()
  const saved = initial.current
  const [expanded, expand] = useState(saved.expanded)
  const filterButton = useRef<HTMLButtonElement>(null)
  const audition = useAudition()

  const [view, setView] = useState<ViewTab>(saved.view)
  const [rows, setRows] = useState(() => {
    try { return localStorage.getItem('sp-catalog-view') === 'list' } catch { return false }
  })
  const [sort, setSort] = useState(saved.sort)
  const [channelFilter, setChannelFilter] = useState<number | undefined>(saved.channelFilter ?? undefined)
  const [pack, setPack] = useState(saved.pack)
  const [packs, setPacks] = useState<string[]>([])
  const [genreFilter, setGenreFilter] = useState(saved.genreFilter)
  const [assetFilter, setAssetFilter] = useState<'ALL' | AssetSymbol>(saved.assetFilter)
  const [bpmMinInput, setBpmMinInput] = useState(saved.bpmMinInput)
  const [bpmMaxInput, setBpmMaxInput] = useState(saved.bpmMaxInput)
  const [keyFilter, setKeyFilter] = useState(saved.keyFilter)
  const [priceMaxInput, setPriceMaxInput] = useState(saved.priceMaxInput)
  const [requiredFlags, setRequiredFlags] = useState(saved.requiredFlags)
  const [queryInput, setQueryInput] = useState(saved.queryInput)
  const [page, setPage] = useState(saved.page)
  const [pageSize, setPageSize] = useState(saved.pageSize)
  const resultsTopRef = useRef<HTMLDivElement>(null)

  const [stems, setStems] = useState<Stem[]>([])
  const [allGenres, setAllGenres] = useState<string[]>(BASE_GENRES)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)

  const [favoriteError, setFavoriteError] = useState('')
  const [favoriteIds, setFavoriteIds] = useState<Set<string>>(() => new Set())
  const [collections, setCollections] = useState<StemCollection[]>([])
  const [activeCollectionId, setActiveCollectionId] = useState<string>(saved.activeCollectionId)
  const [newCollectionName, setNewCollectionName] = useState('')
  const [pageCollectionError, setPageCollectionError] = useState('')
  const [cardCollectionErrors, setCardCollectionErrors] = useState<Record<string, string>>({})
  const [deletingCollectionId, setDeletingCollectionId] = useState<string | null>(null)
  const [inlineCollectionName, setInlineCollectionName] = useState<Record<string, string>>({})
  const baselineLoaded = useRef(false)
  const forceReload = useRef(false)
  function reloadMarketplace() {
    forceReload.current = true
    setReloadToken(n => n + 1)
  }

  const updateBaseline = useCallback((catalogRows: Stem[]) => {
    baselineLoaded.current = true
    const merged = Array.from(
      new Set([
        ...BASE_GENRES,
        ...catalogRows.map((s) => s.genre).filter((g): g is string => Boolean(g && g.trim())),
      ]),
    )
    setAllGenres(merged)
    setPacks([...new Set(catalogRows.map(packName).filter((name): name is string => Boolean(name)))].sort())
  }, [])

  const setCardCollectionError = useCallback((stemId: string, message: string) => {
    setCardCollectionErrors((prev) => {
      if (!message && !(stemId in prev)) return prev
      if (!message) {
        const { [stemId]: _removed, ...rest } = prev
        return rest
      }
      return { ...prev, [stemId]: message }
    })
  }, [])

  const profileTrigger = useRef<HTMLButtonElement>(null)
  const [profileWallet, setProfileWallet] = useState<string | null>(null)
  const requestSeq = useRef(0)
  const restoreScroll = useRef<number | null>(null)
  const leaving = useRef(false)
  const scrollFrame = useRef<number | undefined>(undefined)

  useEffect(() => {
    const state: SavedMarketplace = {
      expanded, view, sort, channelFilter: channelFilter ?? null, genreFilter, pack, bpmMinInput, bpmMaxInput,
      keyFilter, assetFilter, priceMaxInput, requiredFlags, queryInput, activeCollectionId, page, pageSize,
    }
    try {
      sessionStorage.setItem(MARKETPLACE_STATE_KEY, JSON.stringify(state))
    } catch {
      /* In-memory only. */
    }
  }, [expanded, view, sort, channelFilter, genreFilter, pack, bpmMinInput, bpmMaxInput, keyFilter, assetFilter, priceMaxInput, requiredFlags, queryInput, activeCollectionId, page, pageSize])

  useEffect(() => {
    try {
      const value = Number(sessionStorage.getItem(MARKETPLACE_SCROLL_KEY))
      if (Number.isFinite(value) && value > 0) restoreScroll.current = value
    } catch {
      /* In-memory only. */
    }
    const onScroll = () => {
      if (leaving.current || scrollFrame.current) return
      scrollFrame.current = requestAnimationFrame(() => {
        scrollFrame.current = undefined
        if (!leaving.current) saveMarketplaceScroll()
      })
    }
    const onNavigate = (event: MouseEvent) => {
      const anchor = (event.target as Element | null)?.closest?.('a[href^="#"]')
      if (!anchor || anchor.getAttribute('href') === '#marketplace?browse') return
      leaving.current = true
      saveMarketplaceScroll()
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('click', onNavigate, true)
    return () => {
      window.removeEventListener('scroll', onScroll)
      document.removeEventListener('click', onNavigate, true)
      if (scrollFrame.current) cancelAnimationFrame(scrollFrame.current)
    }
  }, [])

  const returnFocus = useRef<HTMLElement | null>(null)
  useEffect(() => {
    if (browsing || !returnFocus.current) return
    const frame = requestAnimationFrame(() => {
      returnFocus.current?.focus()
      returnFocus.current = null
    })
    return () => cancelAnimationFrame(frame)
  }, [browsing])

  const handleAddToStudio = useCallback((stem: Stem, trigger: HTMLElement | null) => {
    returnFocus.current = trigger
    audition.stop()
    saveMarketplaceScroll()
    location.hash = 'marketplace?browse=' + encodeURIComponent(stem.id)
  }, [audition.stop])

  // Load persisted favorites and collections once
  useEffect(() => {
    let closed = false
    void Promise.all([listFavorites(), listCollections()])
      .then(([favs, cols]) => {
        if (closed) return
        setFavoriteIds(new Set(favs.map((f) => f.stemId)))
        setCollections(cols)
        if (cols.length) {
          setActiveCollectionId((current) => cols.some((c) => c.id === current) ? current : cols[0]!.id)
        }
      })
      .catch(() => {})

    return () => {
      closed = true
    }
  }, [])

  const filterState = useMemo<StemFilter>(() => {
    const filter: StemFilter = {}
    if (genreFilter) filter.genre = genreFilter
    if (assetFilter !== 'ALL') filter.asset = assetFilter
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
    if (priceMaxInput.trim() && assetFilter !== 'ALL') {
      try {
        filter.priceMax = parseAssetAmount(priceMaxInput.trim(), assetFilter).toString()
      } catch {
        /* Ignore incomplete numeric entry while typing */
      }
    }
    if (requiredFlags > 0) filter.flags = requiredFlags
    if (queryInput.trim()) filter.q = queryInput.trim()
    return filter
  }, [genreFilter, assetFilter, bpmMinInput, bpmMaxInput, keyFilter, priceMaxInput, requiredFlags, queryInput])

  const filterIssue = (bpmMinInput && filterState.bpmMin === undefined) ||
    (bpmMaxInput && filterState.bpmMax === undefined)
    ? 'Enter a BPM range from 40 to 240, lowest first.'
    : priceMaxInput.trim() && assetFilter === 'ALL'
      ? 'Select XLM or USDC to filter by max price.'
      : priceMaxInput.trim() && filterState.priceMax === undefined
        ? `Enter a valid ${assetFilter} limit.`
        : ''
  const hasActiveFilters = useMemo(
    () =>
      channelFilter !== undefined ||
      Boolean(pack) ||
      Boolean(genreFilter) ||
      assetFilter !== 'ALL' ||
      Boolean(bpmMinInput.trim()) ||
      Boolean(bpmMaxInput.trim()) ||
      Boolean(keyFilter) ||
      Boolean(priceMaxInput.trim()) ||
      requiredFlags > 0 ||
      Boolean(queryInput.trim()),
    [pack, channelFilter, genreFilter, assetFilter, bpmMinInput, bpmMaxInput, keyFilter, priceMaxInput, requiredFlags, queryInput],
  )

  useEffect(() => {
    let closed = false
    const seq = ++requestSeq.current
    const delayMs = queryInput || bpmMinInput || bpmMaxInput || priceMaxInput ? 120 : 0
    const unfiltered = Object.keys(filterState).length === 0
    const timer = setTimeout(() => {
      const force = forceReload.current
      forceReload.current = false
      setLoading(true)
      setError('')
      searchStems(filterState, force)
        .then((rows) => {
          if (!closed && requestSeq.current === seq) {
            if (unfiltered) updateBaseline(rows)
            setStems(rows.filter(row => !channelFilter || row.channels === channelFilter))
            setLoading(false)
          }
        })
        .catch((err) => {
          if (!closed && requestSeq.current === seq) {
            setError(issue(err))
            setLoading(false)
          }
        })
      if (!unfiltered && !baselineLoaded.current) {
        void listings('checkout=1', force)
          .then((catalogRows) => {
            if (!closed) updateBaseline(catalogRows)
          })
          .catch(() => {})
      }
    }, delayMs)

    return () => {
      closed = true
      clearTimeout(timer)
    }
  }, [channelFilter, filterState, reloadToken, queryInput, bpmMinInput, bpmMaxInput, priceMaxInput, updateBaseline])

  const selectedCollection = useMemo(
    () => collections.find((c) => c.id === activeCollectionId) ?? collections[0] ?? null,
    [collections, activeCollectionId],
  )

  const matches = useMemo(() => {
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

  const visibleStems = useMemo(() => {
    const byPack = pack ? matches.filter(row => packName(row) === pack) : matches
    const selected = assetFilter === 'ALL' ? byPack : byPack.filter(row => assetSymbolFor(row.grant) === assetFilter)
    if (sort === 'catalog') return selected
    const cost = (stem: Stem) => isSelfOwned(stem, wallet?.account) ? 0n : BigInt(stem.grant.minPrice)
    return [...selected].sort((a, b) => {
      if (sort === 'price') {
        const aRank = assetSymbolFor(a.grant) === 'XLM' ? 0 : 1
        const bRank = assetSymbolFor(b.grant) === 'XLM' ? 0 : 1
        if (aRank !== bRank) return aRank - bRank
        const diff = cost(a) - cost(b)
        return diff < 0n ? -1 : diff > 0n ? 1 : 0
      }
      if (sort === 'tempo') return (a.bpm || Infinity) - (b.bpm || Infinity)
      return a.title.localeCompare(b.title)
    })
  }, [sort, matches, pack, assetFilter, wallet?.account])

  const pageResetKey = JSON.stringify([
    view, sort, channelFilter ?? null, pack, genreFilter, assetFilter, bpmMinInput, bpmMaxInput,
    keyFilter, assetFilter, priceMaxInput, requiredFlags, queryInput, activeCollectionId,
  ])
  const prevPageResetKey = useRef(pageResetKey)
  useEffect(() => {
    if (prevPageResetKey.current !== pageResetKey) {
      prevPageResetKey.current = pageResetKey
      setPage(1)
    }
  }, [pageResetKey])

  const paged = useMemo(
    () => paginateItems(visibleStems, page, pageSize),
    [visibleStems, page, pageSize],
  )

  useEffect(() => {
    if (audition.activeId && !paged.items.some(stem => stem.id === audition.activeId) && !profileWallet)
      audition.stop()
  }, [audition.activeId, audition.stop, paged.items, profileWallet])

  useEffect(() => {
    if (loading || error || restoreScroll.current === null) return
    const target = restoreScroll.current
    restoreScroll.current = null
    const frame = requestAnimationFrame(() => {
      if (!leaving.current) window.scrollTo(0, target)
    })
    return () => cancelAnimationFrame(frame)
  }, [loading, error, view, rows, sort, visibleStems.length])

  const resetFilters = useCallback(() => {
    setChannelFilter(undefined)
    setPack('')
    setGenreFilter('')
    setAssetFilter('ALL')
    setBpmMinInput('')
    setBpmMaxInput('')
    setKeyFilter('')
    setPriceMaxInput('')
    setRequiredFlags(0)
    setQueryInput('')
  }, [])

  const handleToggleFavorite = useCallback((stemId: string) => {
    setFavoriteError('')
    void toggleFavorite(stemId).then((saved) => {
      setFavoriteIds((prev) => {
        const next = new Set(prev)
        if (saved) next.add(stemId)
        else next.delete(stemId)
        return next
      })
    }).catch(() => setFavoriteError('Could not save favorites. Check browser storage.'))
  }, [])

  const handleCreateCollection = useCallback(
    async (name: string, initialStemId?: string) => {
      if (initialStemId) setCardCollectionError(initialStemId, '')
      else setPageCollectionError('')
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
        if (initialStemId) setCardCollectionError(initialStemId, issue(err))
        else setPageCollectionError(issue(err))
      }
    },
    [setCardCollectionError],
  )

  const handleToggleStemCollection = useCallback(async (collectionId: string, stemId: string) => {
    const updated = await toggleStemInCollection(collectionId, stemId)
    setCollections((prev) => prev.map((c) => (c.id === updated.id ? updated : c)))
  }, [])

  const handleDeleteCollection = useCallback(
    async (collectionId: string) => {
      setPageCollectionError('')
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
          <ViewTabs<ViewTab> className="mp-view-tabs" label="Marketplace view" panel="market-results"
            value={view} onChange={setView} views={[
              { id: 'all', label: 'All stems' },
              { id: 'favorites', label: `Favorites (${favoriteIds.size})` },
              { id: 'collections', label: `Collections (${collections.length})` },
            ]} />
        }
      >
        <p className="mp-current-mix">
          <span>{projectName ? <>Studio · <strong>{projectName}</strong></> : 'Audition recordings and add previews to Studio.'}</span>
          <a href="#marketplace?browse" aria-haspopup="dialog" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={event => {
              returnFocus.current = event.currentTarget
              audition.stop()
            }}>
            Browse for Studio
          </a>
        </p>
      </StudioHeading>

      <section className="fc-band mp-filters" aria-label="Filter stems" onKeyDown={e => {
        if (e.key !== 'Escape' || !expanded) return
        if (CSS.supports('selector(:open)') && e.currentTarget.querySelector('select:open')) return
        expand(false)
        filterButton.current?.focus()
      }}>
        <div className="mp-filter-top">
          <div className="mp-slot-pills" role="group" aria-label="Channels">
            <button
              type="button"
              className="mp-chip"
              aria-pressed={channelFilter === undefined}
              onClick={() => setChannelFilter(undefined)}
            >
              All
            </button>
            {['Mono', 'Stereo'].map((label, idx) => (
              <button
                key={label}
                type="button"
                className="mp-chip"
                aria-pressed={channelFilter === idx + 1}
                onClick={() => setChannelFilter(channelFilter === idx + 1 ? undefined : idx + 1)}
              >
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
          <label className="mp-field">
            <span className="sr-only">Genre</span>
            <Select aria-label="Genre" value={genreFilter} onChange={(e) => setGenreFilter(e.target.value)}>
              <option value="">All genres</option>
              {allGenres.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </Select>
          </label>

          {(packs.length > 0 || pack) && (
            <label className="mp-field">
              <span className="sr-only">Musical pack</span>
              <Select aria-label="Musical pack" value={pack} onChange={e => setPack(e.target.value)}>
                <option value="">All packs</option>
                {packs.map(name => <option key={name} value={name}>{name}</option>)}
              </Select>
            </label>
          )}
          <button type="button" ref={filterButton} className="fc-btn fc-btn-secondary"
            aria-expanded={expanded} onClick={() => expand(!expanded)}>
            <IconSliders /> Filters
          </button>
        </div>
        <div className="mp-filter-grid" hidden={!expanded}>
          <label className="mp-field">
            <span>Min BPM</span>
            <input className="sp-input"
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
            <input className="sp-input"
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
            <Select aria-label="Musical key" value={keyFilter} onChange={(e) => setKeyFilter(e.target.value)}>
              <option value="">Any key</option>
              {MUSICAL_KEYS.map((k) => (
                <option key={k.canonical} value={k.canonical}>
                  {k.canonical} ({k.camelot})
                </option>
              ))}
            </Select>
          </label>

          <label className="mp-field">
            <span>Currency</span>
            <Select
              aria-label="Currency"
              value={assetFilter}
              onChange={(e) => setAssetFilter(e.target.value as 'ALL' | AssetSymbol)}
            >
              <option value="ALL">All currencies</option>
              <option value="XLM">XLM</option>
              <option value="USDC">USDC</option>
            </Select>
          </label>

          <label className="mp-field">
            <span>{assetFilter === 'ALL' ? 'Max price' : `Max ${assetFilter}`}</span>
            <input className="sp-input"
              type="text"
              inputMode="decimal"
              aria-label={assetFilter === 'ALL' ? 'Max price' : `Max price (${assetFilter})`}
              placeholder={assetFilter === 'ALL' ? 'Select currency first' : 'Any'}
              value={priceMaxInput}
              onChange={(e) => setPriceMaxInput(e.target.value)}
            />
          </label>
        </div>

        <div className="mp-filter-bottom">
          <fieldset className="mp-perm-filter" hidden={!expanded}>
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

          {filterIssue && <span role="status" className="sg-field-error">{filterIssue} Invalid filters are ignored.</span>}
          <div className="mp-filter-summary">
            <div className="mp-arrange">
              <Select aria-label="Sort stems" value={sort} onChange={e => setSort(e.target.value)}>
                <option value="catalog">Catalog order</option>
                <option value="price">Lowest price</option>
                <option value="tempo">Lowest BPM</option>
                <option value="title">Title A–Z</option>
              </Select>
              <div className="fc-segmented" role="group" aria-label="Catalog layout">
                {['Covers', 'List'].map((name, i) => (
                  <button key={name} type="button" title={name} aria-label={name} aria-pressed={rows === !!i}
                    onClick={() => {
                      setRows(!!i)
                      try { localStorage.setItem('sp-catalog-view', i ? 'list' : 'covers'); window.dispatchEvent(new Event('stemproof-preferences')) } catch { /* In-memory only. */ }
                    }}>
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
                      <path d={i ? 'M1 2h14v2H1zM1 7h14v2H1zM1 12h14v2H1z' : 'M1 1h6v6H1zM9 1h6v6H9zM1 9h6v6H1zM9 9h6v6H9z'} />
                    </svg>
                  </button>
                ))}
              </div>
            </div>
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

      <div role="tabpanel" id="market-results" ref={resultsTopRef} aria-label={view === 'all' ? 'All stems' : view}>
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
                  setPageCollectionError('')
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
            {pageCollectionError && <p role="alert">{pageCollectionError}</p>}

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
                    <ActionDialog
                      open={deletingCollectionId === col.id}
                      onOpenChange={(open) => setDeletingCollectionId(open ? col.id : null)}
                      label="Delete collection"
                      ariaLabel={`Delete collection ${col.name}`}
                      icon={<IconTrash size={14} />}
                      iconOnly
                      triggerClassName="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                      title={`Delete “${col.name}”?`}
                      description={`Delete “${col.name}” from this browser? Stems stay in the catalog.`}
                    >
                      <div className="ar-import">
                        <button
                          type="button"
                          className="fc-btn fc-btn-primary fc-btn-sm"
                          onClick={() => {
                            setDeletingCollectionId(null)
                            void handleDeleteCollection(col.id).catch(e => setPageCollectionError(issue(e)))
                          }}
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          className="fc-btn fc-btn-secondary fc-btn-sm"
                          onClick={() => setDeletingCollectionId(null)}
                        >
                          Cancel
                        </button>
                      </div>
                    </ActionDialog>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {favoriteError && <p role="alert">{favoriteError}</p>}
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
              onClick={reloadMarketplace}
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
                  : hasActiveFilters ? 'No stems match these filters' : 'No stems available on Testnet yet'}
            </h2>
            <p className="sp-field-hint">
              {view === 'all'
                ? hasActiveFilters ? 'Try a wider tempo range or clear your filters.' : 'Reload to check for new listings.'
                : view === 'favorites'
                  ? 'Use the heart to save a stem.'
                  : 'Choose Collect on a stem to add it here.'}
            </p>
            <div className="sg-row">
              {view === 'all' && !hasActiveFilters && (
                <button type="button" className="fc-btn fc-btn-secondary fc-btn-sm" onClick={reloadMarketplace}>
                  Reload marketplace
                </button>
              )}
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
          <>
          <div className="mp-grid" data-layout={rows ? 'list' : 'covers'}>
            {paged.items.map((stem) => {
              const self = isSelfOwned(stem, wallet?.account)
              const previewOnly = isPreviewOnly(stem)
              const stemAsset = assetSymbolFor(stem.grant)
              const priceLabel = previewOnly
                ? 'Not for sale'
                : self
                  ? `0 ${stemAsset} (Your stem)`
                  : formatAssetWithSymbol(stem.grant.minPrice, stemAsset)
              const isActive = audition.activeId === stem.id
              const isPlaying = isActive && audition.playing
              const isLoadingAudio = audition.loadingId === stem.id
              const saved = favoriteIds.has(stem.id)
              const camelot = camelotForKey(stem.musicalKey)
              const durationSec = stem.durationSeconds ?? Number((stem.frames / 48000).toFixed(1))
              const lockedLabels = editRights.filter(([bit]) => !(stem.grant.allowedFlags & bit)).map(([, label]) => label)
              const progressPct =
                isActive && (audition.duration || durationSec) > 0
                  ? Math.min(100, Math.round((audition.currentTime / (audition.duration || durationSec)) * 100))
                  : 0
              const memberCount = collections.filter((c) => c.stemIds.includes(stem.id)).length

              return (
                <article key={stem.id} className="mp-card" data-playing={isPlaying}>
                  <div className="mp-card-head">
                    <div className="mp-card-sleeve-wrap">
                      <RecordingCover stem={stem} pack={packName(stem)} />
                      <span className="mp-imprint">{stem.channels === 2 ? 'Stereo' : 'Mono'}</span>
                      <button
                        type="button"
                        className="fc-btn fc-btn-icon mp-play-btn"
                        aria-label={isPlaying ? `Pause ${stem.title}` : `Play ${stem.title}`}
                        aria-pressed={isPlaying}
                        onClick={e => {
                          e.currentTarget.closest('main')?.querySelector<HTMLAudioElement>('.supervisor audio')?.pause()
                          audition.toggle(stem)
                        }}
                      >
                        <span>{isPlaying ? <IconPause size={18} /> : <IconPlay size={18} />}</span>
                      </button>
                      {isActive && audition.samples && (
                        <span className="mp-audition-track">
                          <Wave pcm={audition.samples} count={audition.samples.length} played={progressPct / 100} />
                          <input type="range" aria-label={'Seek ' + stem.title} min="0" max={audition.duration}
                            step="0.1" value={audition.currentTime} aria-valuetext={formatAudioTime(audition.currentTime)}
                            onChange={e => audition.seek(stem, e.target.valueAsNumber)} />
                        </span>
                      )}
                    </div>

                    <div className="mp-card-heading">
                      <div className="mp-card-title-row">
                        <h3>{stem.title}</h3>
                        <span className="mp-slot-pill">
                          <span>{stem.channels === 2 ? 'Stereo' : 'Mono'}</span>
                        </span>
                      </div>
                      <div className="mp-card-artist-row">
                        <button
                          type="button"
                          className="mp-artist-link"
                          onClick={(event) => {
                            profileTrigger.current = event.currentTarget
                            setProfileWallet(musicianAddress(stem.grant))
                          }}
                        >
                          {stem.artistName}
                        </button>
                      </div>
                    </div>

                    <div className="mp-card-price">
                      <strong className={self && !previewOnly ? 'sg-self-price' : undefined}>
                        {self && !previewOnly ? (
                          <>
                            <span className="mp-price-unit">{`0 ${stemAsset}`}</span>{' '}
                            <span className="mp-price-note">(Your stem)</span>
                          </>
                        ) : (
                          priceLabel
                        )}
                      </strong>
                      <span className="mp-duration">{isLoadingAudio ? 'Loading…' : isActive
                        ? formatAudioTime(audition.currentTime) + ' / ' + formatAudioTime(audition.duration || durationSec)
                        : durationSec.toFixed(1) + 's'}</span>
                    </div>
                  </div>

                  <div className="mp-card-specs">
                    {stem.seeded && <span>{[packName(stem), 'Project-controlled demo'].filter(Boolean).join(' · ')}</span>}
                    <span className="mp-asset-badge">{stemAsset}</span>
                    {!stem.seeded && stemAsset === 'XLM' && stem.grant.payeeMuxId == null && !previewOnly && (
                      <span>Negotiable</span>
                    )}
                    {stem.grant.pqKeyId != null && <span>ML-DSA-44</span>}
                    {stem.grant.payeeMuxId != null && (
                      <span className="sp-mono">W-routing {stem.grant.payeeMuxId}</span>
                    )}
                    {stem.genre && <span>{stem.genre}</span>}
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

                  <details className="mp-rights">
                    <summary><StatusBadge tone={lockedLabels.length ? 'warn' : 'pass'}>
                      {previewOnly ? 'Preview only' : lockedLabels.length > 1 ? `${lockedLabels.length} restrictions`
                        : lockedLabels.length ? `${lockedLabels[0]} locked` : 'All edits allowed'}
                    </StatusBadge> Terms</summary>
                    <div className="mp-terms-sheet">
                      {previewOnly && (
                        <p className="mp-terms-warn">
                          Checkout requires permission to distribute the mix and hand off the source recording.
                        </p>
                      )}
                      {(previewOnly || lockedLabels.length > 1) && (
                        <div className="mp-terms-group">
                          <span className="mp-terms-label">Locked</span>
                          <div className="mp-terms-chips">
                            {lockedLabels.map((label) => (
                              <span className="mp-terms-chip mp-terms-chip-warn" key={label}>
                                {label}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}
                      <p className="terms-copy">{stem.agreement}</p>
                      {stem.tags?.length ? (
                        <div className="mp-terms-chips">
                          {stem.tags.map((tag) => (
                            <span className="mp-terms-chip" key={tag}>
                              {tag}
                            </span>
                          ))}
                        </div>
                      ) : null}
                      {stem.id.length === 36 && (
                        <div className="mp-terms-foot">
                          <ReportRecording multi id={stem.id} />
                        </div>
                      )}
                    </div>
                  </details>

                  <div className="mp-card-actions">
                    <button
                      type="button"
                      className="fc-btn fc-btn-ghost fc-btn-sm fc-btn-icon mp-favorite"
                      aria-label={saved ? `Remove ${stem.title} from favorites` : `Save ${stem.title} to favorites`}
                      title={saved ? 'Remove favorite' : 'Save favorite'}
                      aria-pressed={saved}
                      onClick={() => handleToggleFavorite(stem.id)}
                    >
                      <IconFavorite fill={saved ? 'currentColor' : 'none'} />
                    </button>

                    <ActionDialog
                      label={memberCount > 0 ? `Collect (${memberCount})` : 'Collect'}
                      title={`Save "${stem.title}" to collection`}
                      description="Group stems locally in this browser for upcoming mixes."
                      onOpenChange={() => setCardCollectionError(stem.id, '')}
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
                                      onChange={() => void handleToggleStemCollection(col.id, stem.id).catch(e => setCardCollectionError(stem.id, issue(e)))}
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
                              setCardCollectionError(stem.id, '')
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
                        {cardCollectionErrors[stem.id] && <p role="alert">{cardCollectionErrors[stem.id]}</p>}
                      </div>
                    </ActionDialog>

                    {!previewOnly && <button
                      type="button"
                      className="fc-btn fc-btn-primary fc-btn-sm mp-add-studio-btn"
                      aria-haspopup="dialog"
                      onClick={event => handleAddToStudio(stem, event.currentTarget)}
                    >
                      {inStudio.includes(stem.id) ? 'In Studio' : 'Add to Studio'}
                    </button>}
                  </div>
                </article>
              )
            })}
          </div>
          <div className="mp-pagination-wrap">
            <Pagination
              page={paged.page}
              pageSize={paged.pageSize}
              totalItems={paged.totalItems}
              onPageChange={setPage}
              pageSizeOptions={MARKETPLACE_PAGE_SIZES}
              onPageSizeChange={(next) => { setPageSize(next); setPage(1) }}
              label="Marketplace pagination"
              itemLabel={['stem', 'stems']}
              scrollTargetRef={resultsTopRef}
            />
          </div>
          </>
        )}

      </div>
      <MusicianProfile
        inStudio={inStudio}
        trigger={profileTrigger}
        wallet={profileWallet}
        viewerWallet={wallet?.account}
        favoriteIds={favoriteIds}
        audition={audition}
        onClose={() => setProfileWallet(null)}
        onToggleFavorite={handleToggleFavorite}
        onAddToStudio={stem => handleAddToStudio(stem, profileTrigger.current)}
      />
    </div>
  )
}
