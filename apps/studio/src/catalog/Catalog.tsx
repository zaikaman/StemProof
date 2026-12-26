import { useEffect, useRef, useState } from 'react'
import {
  IconCheck,
  IconPause,
  IconPlay,
  IconPlus,
  Pagination,
  usePagination,
} from '@stemproof/ui'
import {
  listCollections,
  listFavorites,
  toggleFavorite,
  toggleStemInCollection,
  type StemCollection,
} from '../marketplace/favorites'
import { assetSymbolFor } from './rules'
import { parseAssetAmount, type AssetSymbol } from '../orders/money'
import { isPreviewOnly } from './api'
import { editRights, packName, previewUrl, type Listing } from './arrangement'
import { RecordingRow } from './RecordingRow'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'

export function Catalog({
  rows,
  reload,
  add,
  start,
  account,
  selected,
  loading,
}: {
  rows: Listing[]
  reload: () => void
  add: (row: Listing) => void
  start?: ((row: Listing) => void) | undefined
  account: string | undefined
  selected: Listing[]
  loading: boolean
}) {
  const [pack, setPack] = useState('')
  const packs = new Map(rows.flatMap(row => {
    const name = packName(row)
    return name ? [[name, row] as const] : []
  }))
  const [search, setSearch] = useState('')
  const player = useRef<HTMLAudioElement | null>(null)
  const [playing, play] = useState('')
  const [error, report] = useState('')
  const [stereo, setStereo] = useState(false)
  const [assetFilter, setAssetFilter] = useState<'ALL' | AssetSymbol>('ALL')
  const [genre, style] = useState('')
  const [key, tune] = useState('')
  const [bpm, tempo] = useState('')
  const [price, max] = useState('')
  const [rights, requireRights] = useState(0)
  const [saved, onlySaved] = useState(false)
  const [favorites, favorite] = useState<string[]>([])
  const [collections, setCollections] = useState<StemCollection[]>([])
  const [collection, filterCollection] = useState('')
  useEffect(() => {
    void Promise.all([listFavorites(), listCollections()])
      .then(([saved, groups]) => {
        favorite(saved.map((item) => item.stemId))
        setCollections(groups)
      })
      .catch(() => report('Could not load your saved recordings.'))
  }, [])
  const group = collections.find((item) => item.id === collection)
  const trimmedPrice = price.trim()
  let maxStroops: bigint | undefined
  let priceInvalid = false
  if (trimmedPrice) {
    try {
      maxStroops = parseAssetAmount(trimmedPrice, assetFilter === 'USDC' ? 'USDC' : 'XLM')
    } catch {
      priceInvalid = true
    }
  }
  const matches = rows
    .filter(
      (r) =>
        (!pack || packName(r) === pack) &&
        (!genre || r.genre?.toLowerCase().includes(genre.toLowerCase())) &&
        (!key || r.musicalKey?.toLowerCase().includes(key.toLowerCase())) &&
        (!bpm || (r.bpm && Math.abs(r.bpm - Number(bpm)) <= 5)) &&
        (!group || group.stemIds.includes(r.id)) &&
        (!saved || favorites.includes(r.id)) &&
        (!stereo || r.channels === 2) &&
        (assetFilter === 'ALL' || assetSymbolFor(r.grant) === assetFilter) &&
        (!trimmedPrice || priceInvalid || r.grant.payee === account || BigInt(r.grant.minPrice) <= maxStroops!) &&
        (rights & r.grant.allowedFlags) === rights,
    )
    .filter((r) => [r.title, r.artistName, r.genre, r.musicalKey, ...(r.tags ?? [])].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
  const catalogPage = usePagination(matches, {
    defaultPageSize: 8,
    resetKey: [pack, search, stereo, assetFilter, genre, key, bpm, price, rights, saved, collection].join('|'),
  })
  useEffect(
    () => () => {
      player.current?.pause()
      player.current = null
    },
    [],
  )
  function stop() {
    player.current?.pause()
    player.current = null
    play('')
    report('')
  }
  useEffect(() => {
    if (playing && !catalogPage.items.some(row => row.id === playing)) stop()
  }, [playing, catalogPage.items])

  function listen(row: Listing) {
    stop()
    if (playing === row.id) return
    const audio = new Audio(previewUrl(row))
    player.current = audio
    play(row.id)
    audio.onended = () => {
      if (player.current === audio) stop()
    }
    void audio.play().catch(() => {
      if (player.current !== audio) return
      stop()
      report('Could not play the preview for ' + row.title + '.')
    })
  }
  return (
    <>
      <div className="ar-search">
        <input
          type="search"
          className="sp-input"
          aria-label="Search recordings"
          placeholder="Search titles, artists or sounds"
          value={search}
          onChange={(e) => {
            stop()
            setSearch(e.target.value)
          }}
        />
        <button
          className={secondary}
          onClick={() => {
            stop()
            reload()
          }}
        >
          Refresh catalog
        </button>
      </div>
      {(packs.size > 0 || pack) && (
        <select className="sp-input" aria-label="Musical pack" value={pack}
          onChange={event => { stop(); setPack(event.target.value) }}>
          <option value="">All recordings</option>
          {[...packs].sort(([a],[b]) => a.localeCompare(b)).map(([name, row]) =>
            <option key={name} value={name}>{name} · {row.genre} · {row.bpm} BPM</option>
          )}
        </select>
      )}
      <details className="ar-filters">
        <summary>
          Filters · {matches.length} of {rows.length}
        </summary>
        <div className="ar-rights">
          <label>
            <input type="checkbox" checked={saved} onChange={() => onlySaved(!saved)} />
            Favorites
          </label>
          <label>
            <input type="checkbox" checked={stereo} onChange={() => setStereo(!stereo)} />
            Stereo
          </label>
          {collections.map((item) => (
            <label key={item.id}>
              <input
                type="checkbox"
                checked={item === group}
                onChange={() => filterCollection(item === group ? '' : item.id)}
              />
              {item.name}
            </label>
          ))}
          {editRights.map(([bit, label]) => (
            <label key={bit}>
              <input type="checkbox" checked={!!(rights & bit)} onChange={() => requireRights(rights ^ bit)} />
              {label}
            </label>
          ))}
        </div>
        <div className="ar-fields">
          <label>
            Genre
            <input className="sp-input" value={genre} onChange={(e) => style(e.target.value)} />
          </label>
          <label>
            Key
            <input className="sp-input" value={key} onChange={(e) => tune(e.target.value)} />
          </label>
          <label>
            BPM ±5
            <input
              className="sp-input"
              type="number"
              min={40}
              max={240}
              value={bpm}
              onChange={(e) => tempo(e.target.value)}
            />
          </label>
        </div>
        <label>
          Currency
          <select
            className="sp-input"
            aria-label="Currency"
            value={assetFilter}
            onChange={(e) => setAssetFilter(e.target.value as 'ALL' | AssetSymbol)}
          >
            <option value="ALL">All currencies</option>
            <option value="XLM">XLM</option>
            <option value="USDC">USDC</option>
          </select>
        </label>
        <label>
          Maximum {assetFilter === 'USDC' ? 'USDC' : 'XLM'}
          <input
            className="sp-input"
            type="text"
            inputMode="decimal"
            placeholder="Any"
            value={price}
            onChange={(e) => max(e.target.value)}
          />
        </label>
        {priceInvalid && (
          <span role="status" className="sg-field-error">
            Enter a valid {assetFilter === 'USDC' ? 'USDC' : 'XLM'} limit.
          </span>
        )}
      </details>
      {error && <p role="alert">{error}</p>}
      {selected.length >= 16 && <p>All 16 licenses are in use. Remove a recording to add another.</p>}
      {!loading && !matches.length && (
        <p>{rows.length ? 'No matches. Try another title or artist.' : 'No recordings to show.'}</p>
      )}
      {catalogPage.items.map((row) => {
        const unavailable = isPreviewOnly(row)
        const included = selected.some((s) => s.grant.source === row.grant.source)
        return (
          <RecordingRow
            key={row.id}
            groups={
              collections.length > 0 && (
                <div className="ar-import">
                  {collections.map((item) => (
                    <button
                      className={secondary}
                      key={item.id}
                      aria-pressed={item.stemIds.includes(row.id)}
                      onClick={async () => {
                        try {
                          const updated = await toggleStemInCollection(item.id, row.id)
                          setCollections((items) => items.map((c) => (c.id === updated.id ? updated : c)))
                        } catch {
                          report('Cannot update this collection.')
                        }
                      }}
                    >
                      {item.stemIds.includes(row.id) ? 'Remove from ' : 'Save to '}
                      {item.name}
                    </button>
                  ))}
                </div>
              )
            }
            row={row}
            price={row.grant.payee === account ? '0' : row.grant.minPrice}
            audition={
              <button
                aria-label={(playing === row.id ? 'Stop preview of ' : 'Play preview of ') + row.title}
                onClick={() => listen(row)}
              >
                {playing === row.id ? <IconPause /> : <IconPlay />}
              </button>
            }
          >
            <div className="ar-import">
              <button
                className={secondary}
                aria-pressed={favorites.includes(row.id)}
                aria-label={'Favorite ' + row.title}
                onClick={async () => {
                  try {
                    const added = await toggleFavorite(row.id)
                    favorite((items) => (added ? [...items, row.id] : items.filter((id) => id !== row.id)))
                  } catch {
                    report('Cannot save favorites in this browser.')
                  }
                }}
              >
                {favorites.includes(row.id) ? 'Saved' : 'Save'}
              </button>
              <button
                className={secondary}
                disabled={loading || unavailable || included || selected.length >= 16}
                onClick={() => {
                  stop()
                  add(row)
                }}
              >
                {included ? (
                  <>
                    <IconCheck size={14} />
                    In mix
                  </>
                ) : (
                  <>
                    <IconPlus size={14} />
                    {unavailable ? 'Preview only' : 'Add to mix'}
                  </>
                )}
              </button>
              {start && !unavailable && <button className={secondary} disabled={loading} onClick={() => {
                stop()
                start(row)
              }}>New project</button>}
            </div>
          </RecordingRow>
        )
      })}
      <Pagination
        compact
        page={catalogPage.page}
        pageSize={catalogPage.pageSize}
        totalItems={catalogPage.totalItems}
        onPageChange={(next) => {
          stop()
          catalogPage.setPage(next)
        }}
        pageSizeOptions={[8, 16, 32]}
        onPageSizeChange={(next) => {
          stop()
          catalogPage.setPageSize(next)
        }}
        label="Catalog recordings pagination"
        itemLabel={['recording', 'recordings']}
      />
    </>
  )
}
