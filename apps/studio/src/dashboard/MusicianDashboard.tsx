import { ConfidentialPayout } from './ConfidentialPayout'
import { MyReports } from '../catalog/MyReports'
import { saveEvidence } from '@stemproof/ui'
import { payouts, payoutCsv } from './payouts'
import { RecordingCover } from '../catalog/RecordingCover'
import { useEffect, useState } from 'react'
import './dashboard.css'
import { MusicianRequests } from '../catalog/Permissions'
import {
  SoundField,
  IconDownload,
  IconWallet,
  IconTrash,
  IconExternalLink,
  Fingerprint,
  ListRowsSkeleton,
  Pagination,
  StatusBadge,
  formatUtcSeconds,
  usePagination,
} from '@stemproof/ui'
import {
  getDashboard,
  isPreviewOnly,
  issue,
  unlistStem,
  updateMusicianProfile,
  type BestSeller,
  type Dashboard,
  type Listing,
} from '../catalog/api'
import { ARRANGEMENT_ASSETS } from '@stemproof/stellar'
import { assetSymbolFor } from '../catalog/rules'
import { formatAssetAmount, formatAssetWithSymbol, formatXlm, type AssetSymbol } from '../orders/money'
import { useWallet } from '../wallet/WalletContext'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'
const BEST_SELLER_ASSETS: readonly AssetSymbol[] = ['XLM', 'USDC']

function compareBestSellers(a: BestSeller, b: BestSeller): number {
  const aEarned = BigInt(a.earnedStroops)
  const bEarned = BigInt(b.earnedStroops)
  if (aEarned !== bEarned) return aEarned > bEarned ? -1 : 1
  if (b.salesCount !== a.salesCount) return b.salesCount - a.salesCount
  return a.title.localeCompare(b.title, 'en') || a.id.localeCompare(b.id, 'en')
}

function groupBestSellers(data: Pick<Dashboard, 'bestSellers' | 'bestSellersByAsset'>): Record<AssetSymbol, BestSeller[]> {
  if (data.bestSellersByAsset) {
    return {
      XLM: [...data.bestSellersByAsset.XLM].sort(compareBestSellers),
      USDC: [...data.bestSellersByAsset.USDC].sort(compareBestSellers),
    }
  }
  const grouped: Record<AssetSymbol, BestSeller[]> = { XLM: [], USDC: [] }
  for (const item of data.bestSellers) {
    grouped[item.asset ?? assetSymbolFor(item.grant)].push(item)
  }
  grouped.XLM.sort(compareBestSellers)
  grouped.USDC.sort(compareBestSellers)
  return grouped
}

function meterPercent(amount: bigint, peak: bigint): number {
  if (peak <= 0n || amount <= 0n) return 0
  return Number((amount * 10000n) / peak) / 100
}

function listingStatus(stem: Listing, now: number) {
  if (stem.active === false) return { label: 'Unlisted', tone: 'neutral' } as const
  const from = Number(stem.grant.validFrom)
  const until = Number(stem.grant.validUntil)
  if (now < from) return { label: 'Scheduled', tone: 'info' } as const
  if (now >= until) return { label: 'Expired', tone: 'warn' } as const
  return { label: 'Available', tone: 'pass' } as const
}

function SalesHistory({ sales: rows }: Pick<Dashboard, 'sales'>) {
  const [recording, select] = useState('')
  const [assetFilter, setAssetFilter] = useState<'' | AssetSymbol>('')
  const [from, start] = useState('')
  const [to, end] = useState('')
  const { sales, totalsByAsset, transactions, trend } = payouts(rows, recording, from, to, assetFilter)
  const peakByAsset: Record<AssetSymbol, bigint> = {
    XLM: trend.reduce((m, [, x]) => (x.asset === 'XLM' && x.amount > m ? x.amount : m), 1n),
    USDC: trend.reduce((m, [, x]) => (x.asset === 'USDC' && x.amount > m ? x.amount : m), 1n),
  }
  const filterKey = `${recording}|${assetFilter}|${from}|${to}`
  const salesPage = usePagination(sales, { defaultPageSize: 10, resetKey: filterKey })
  const trendPage = usePagination(trend, { defaultPageSize: 10, resetKey: filterKey })
  const hasUsdc = rows.some((r) => assetSymbolFor({ asset: r.asset }) === 'USDC')
  return (
    <section className="md-section md-history" aria-label="Payouts">
      <div className="md-section-title">
        <h2>Sales history</h2>
      </div>
      <div className="md-payout-toolbar">
        <div className="md-payout-filters">
          <label>
            Asset
            <select
              className="sp-input"
              aria-label="Filter payouts by asset"
              value={assetFilter}
              onChange={(e) => setAssetFilter(e.target.value as '' | AssetSymbol)}
            >
              <option value="">All assets</option>
              <option value="XLM">XLM</option>
              <option value="USDC">USDC</option>
            </select>
          </label>
          <label>
            Recording
            <select
              className="sp-input"
              value={recording}
              onChange={(e) => select(e.target.value)}
            >
              <option value="">All recordings</option>
              {[...new Map(rows.map((r) => [r.stemId, r.stemTitle]))].map(([id, name]) => (
                <option key={id} value={id}>
                  {name} · {id.slice(0, 8)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Recorded from (UTC)
            <input className="sp-input" type="date" value={from} onChange={(e) => start(e.target.value)} />
          </label>
          <label>
            Through (UTC)
            <input className="sp-input" type="date" value={to} onChange={(e) => end(e.target.value)} />
          </label>
        </div>
        <div className="sg-row">
          <button
            type="button"
            className={secondary}
            disabled={!sales.some((s) => assetSymbolFor({ asset: s.asset }) === 'XLM')}
            onClick={() => saveEvidence('testnet-payouts-xlm.csv', payoutCsv(sales, 'XLM'), 'text/csv;charset=utf-8')}
          >
            <IconDownload size={14} />
            Export XLM CSV
          </button>
          <button
            type="button"
            className={secondary}
            disabled={!sales.some((s) => assetSymbolFor({ asset: s.asset }) === 'USDC')}
            onClick={() => saveEvidence('testnet-payouts-usdc.csv', payoutCsv(sales, 'USDC'), 'text/csv;charset=utf-8')}
          >
            <IconDownload size={14} />
            Export USDC CSV
          </button>
        </div>
      </div>
      <div className="md-payout-summary">
        <p role="status">
          {formatAssetAmount(totalsByAsset.XLM, 'XLM')} Testnet XLM
          {(hasUsdc || totalsByAsset.USDC > 0n) ? ` · ${formatAssetAmount(totalsByAsset.USDC, 'USDC')} Testnet USDC` : ''} · {sales.length} {sales.length === 1 ? 'payout' : 'payouts'} · {transactions}{' '}
          {transactions === 1 ? 'transaction' : 'transactions'}
        </p>
      </div>
      {!!trend.length && (
        <details className="md-trend-box">
          <summary>Monthly earnings by recording and asset · UTC</summary>
          <table className="sp-table md-trend" aria-label="Monthly earnings by asset">
            <thead>
              <tr>
                <th>Month</th>
                <th>Recording</th>
                <th>Asset</th>
                <th>Payouts</th>
                <th>Earned</th>
              </tr>
            </thead>
            <tbody>
              {trendPage.items.map(([id, x]) => (
                <tr key={id}>
                  <td>{x.month}</td>
                  <td>
                    {x.name} · {id.split('/').pop()?.slice(0, 8)}
                  </td>
                  <td>{x.asset}</td>
                  <td>
                    {x.count} {x.count === 1 ? 'payout' : 'payouts'}
                  </td>
                  <td>
                    {formatAssetWithSymbol(x.amount, x.asset)}
                    <div className="md-earning-bar" aria-hidden>
                      <span style={{ width: Number((x.amount * 10000n) / peakByAsset[x.asset]) / 100 + '%' }} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="md-pagination-wrap">
            <Pagination
              compact
              page={trendPage.page}
              pageSize={trendPage.pageSize}
              totalItems={trendPage.totalItems}
              onPageChange={trendPage.setPage}
              label="Monthly earnings pagination"
              itemLabel={['entry', 'entries']}
            />
          </div>
        </details>
      )}
      <div className="md-console">
        {!sales.length ? (
          <div className="md-empty-console">
            <p>
              {rows.length ? 'No payouts match these filters.' : 'Settled Testnet payments will appear here.'}
            </p>
          </div>
        ) : (
          <table className="sp-table" aria-label="Sales history">
          <thead>
            <tr>
              <th>Recording</th>
              <th>Recorded</th>
              <th>Transaction</th>
              <th>Earned</th>
            </tr>
          </thead>
          <tbody>
            {salesPage.items.map((sale) => {
              const saleAsset = assetSymbolFor({ asset: sale.asset })
              return (
              <tr key={sale.txHash + sale.stemId}>
                <td>
                  <details>
                    <summary>{sale.stemTitle}</summary>
                    <dl className="md-sale-details">
                      <div>
                        <dt>Ledger</dt>
                        <dd>{sale.ledger}</dd>
                      </div>
                      <div>
                        <dt>Order ID</dt>
                        <dd>
                          <Fingerprint label="Order ID" value={sale.orderId} />
                        </dd>
                      </div>
                      <div>
                        <dt>Buyer wallet</dt>
                        <dd>
                          <Fingerprint label="Buyer wallet" value={sale.buyerWallet} />
                        </dd>
                      </div>
                      {sale.payeeMuxId != null && (
                        <div>
                          <dt>Treasury routing ID</dt>
                          <dd className="sp-mono">{sale.payeeMuxId}</dd>
                        </div>
                      )}
                    </dl>
                  </details>
                </td>
                <td>
                  <time dateTime={sale.createdAt}>
                    {new Date(sale.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' })}
                  </time>
                </td>
                <td>
                  <a
                    className="md-explorer sp-mono"
                    href={'https://stellar.expert/explorer/testnet/tx/' + sale.txHash}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={'View ' + sale.stemTitle + ' on Stellar Expert, ledger ' + sale.ledger}
                  >
                    {sale.txHash.slice(0, 7)}…{sale.txHash.slice(-6)} <IconExternalLink size={12} />
                  </a>
                </td>
                <td>
                  {formatAssetWithSymbol(sale.priceStroops, saleAsset)}
                  {sale.payeeMuxId != null && (
                    <span className="sp-field-hint sp-mono" style={{ display: 'block', marginTop: 2 }}>
                      ID {sale.payeeMuxId}
                    </span>
                  )}
                </td>
              </tr>
              )
            })}
          </tbody>
        </table>
      )}
      {sales.length > 0 && (
        <div className="md-pagination-wrap">
          <Pagination
            page={salesPage.page}
            pageSize={salesPage.pageSize}
            totalItems={salesPage.totalItems}
            onPageChange={salesPage.setPage}
            pageSizeOptions={[10, 25, 50]}
            onPageSizeChange={salesPage.setPageSize}
            label="Sales history pagination"
            itemLabel={['payout', 'payouts']}
          />
        </div>
      )}
      </div>
    </section>
  )
}

export function MusicianDashboard({
  account,
}: {
  account: string | undefined
}) {
  const { wallet, connectSession, setPickerOpen, busy: connecting } = useWallet()
  const owner = wallet?.account === account ? wallet : undefined
  const [data, setData] = useState<Dashboard>()
  const [revision, refresh] = useState(0)
  const [days, windowDays] = useState(0)
  const [view, setView] = useState<'Listings' | 'Payouts' | 'Best sellers'>('Listings')
  const [editing, edit] = useState(false)
  const [retiring, retire] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [now, tick] = useState(() => Date.now() / 1000)

  useEffect(() => {
    const timer = setInterval(() => tick(Date.now() / 1000), 30_000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    if (!account) return
    let closed = false
    fail('')
    setData(undefined)
    getDashboard(account, true)
      .then((result) => {
        if (!closed) setData(result)
      })
      .catch((e) => {
        if (!closed) fail(issue(e))
      })
    return () => {
      closed = true
    }
  }, [account, revision])

  const allStatuses = (data?.listings ?? []).map((stem) => ({ stem, status: listingStatus(stem, now) }))
  const filteredListings = allStatuses.filter(
    ({ stem, status }) =>
      !days || (status.label === 'Available' && Number(stem.grant.validUntil) <= now + days * 86400),
  )
  const listingsPage = usePagination(filteredListings, {
    defaultPageSize: 10,
    resetKey: `${account ?? ''}|${days}`,
  })

  async function save(action: () => Promise<void>) {
    wait(true)
    fail('')
    try {
      await action()
      edit(false)
      retire('')
      setData(undefined)
      refresh((n) => n + 1)
    } catch (e) {
      fail(issue(e))
    } finally {
      wait(false)
    }
  }

  if (!account)
    return (
      <section className="sp-card studio-start">
        <SoundField scene="requests" />
        <div className="sg-form">
          <h2>Open your artist profile</h2>
          <p>
            Connect the payout wallet you used to publish. You can edit your profile, manage listings and trace each
            sale on Stellar Testnet.
          </p>
          <div className="sg-row">
            {location.protocol !== 'file:' && (
              <button className="fc-btn fc-btn-primary" disabled={connecting} onClick={() => setPickerOpen(true)}>
                <IconWallet />
                Choose wallet
              </button>
            )}
            <button className="fc-btn fc-btn-secondary" disabled={connecting} onClick={() => void connectSession()}>
              {connecting ? 'Activating…' : 'Use Testnet wallet'}
            </button>
          </div>
        </div>
      </section>
    )
  if (!data)
    return (
      <section className="fc-band sg-row">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <button className={secondary} onClick={() => refresh((n) => n + 1)}>
              Retry
            </button>
          </>
        ) : (
          <ListRowsSkeleton rows={3} label="Loading dashboard…" />
        )}
      </section>
    )

  const { profile, listings, sales } = data
  const groupedBestSellers = groupBestSellers(data)
  const activeBestSellerAssets = BEST_SELLER_ASSETS.filter((asset) => groupedBestSellers[asset].length > 0)
  const statuses = allStatuses
  const counts = { Available: 0, Scheduled: 0, Expired: 0, Unlisted: 0 }
  const visible = filteredListings
  for (const item of statuses) counts[item.status.label]++
  return (
    <>
      <section className="sp-card sg-form artist-panel md-hero">
        <div className="md-hero-top">
          <div className="artist-id">
            <span aria-hidden="true">{Array.from(profile.displayName.trim())[0]?.toUpperCase()}</span>
            <div className="md-artist-meta">
              <h2>{profile.displayName}</h2>
              {profile.bio && <p className="md-artist-bio">{profile.bio}</p>}
              {profile.genres.length > 0 && (
                <div className="md-genre-list">
                  {profile.genres.map((g) => (
                    <span className="md-genre-chip" key={g}>{g}</span>
                  ))}
                </div>
              )}
            </div>
          </div>
          {owner ? (
            <button
              className={secondary}
              disabled={busy}
              aria-expanded={editing}
              onClick={() => {
                edit(!editing)
                retire('')
                fail('')
              }}
            >
              {editing ? 'Cancel' : 'Edit profile'}
            </button>
          ) : (
            <Fingerprint label="Payout wallet" value={account} />
          )}
        </div>
        {editing && owner && (
          <div className="md-editor-wrap">
          <form
            className="sg-form md-editor"
            onSubmit={(e) => {
              e.preventDefault()
              const fields = new FormData(e.currentTarget)
              const genres = [
                ...new Set(
                  String(fields.get('genres'))
                    .split(',')
                    .map((g) => g.trim())
                    .filter(Boolean),
                ),
              ]
              if (genres.length > 8 || genres.some((g) => g.length > 40)) {
                fail('Enter up to eight genres, each 40 characters or fewer.')
                return
              }
              void save(() =>
                updateMusicianProfile(owner, {
                  displayName: String(fields.get('name')).trim(),
                  bio: String(fields.get('bio')).trim(),
                  genres,
                }),
              )
            }}
          >
            <label>
              Display name
              <input
                className="sp-input"
                name="name"
                required
                pattern=".*\S.*"
                maxLength={120}
                defaultValue={profile.displayName}
              />
            </label>
            <label>
              Genres, separated by commas
              <input className="sp-input" name="genres" defaultValue={profile.genres.join(', ')} />
            </label>
            <label>
              Public bio
              <input className="sp-input" name="bio" maxLength={500} defaultValue={profile.bio} />
            </label>
            <div className="sg-row">
              <button className={primary} disabled={busy}>
                {busy ? 'Saving…' : 'Save profile'}
              </button>
              {error && <p role="alert">{error}</p>}
            </div>
          </form>
          </div>
        )}
        <dl className="md-totals">
          <div>
            <dt>Testnet XLM</dt>
            <dd>{formatXlm(data.totalsByAsset?.XLM ?? data.totalEarnedStroops)} XLM</dd>
          </div>
          {(data.totalsByAsset?.USDC && BigInt(data.totalsByAsset.USDC) > 0n) ||
          data.listings.some((l) => assetSymbolFor(l.grant) === 'USDC') ? (
            <div>
              <dt>Testnet USDC</dt>
              <dd>{formatAssetAmount(data.totalsByAsset?.USDC ?? '0', 'USDC')} USDC</dd>
            </div>
          ) : null}
          <div>
            <dt>Available now</dt>
            <dd>{counts.Available}</dd>
          </div>
          <div>
            <dt>Payouts</dt>
            <dd>{data.totalSalesCount}</dd>
          </div>
        </dl>
      </section>
      {owner && <MusicianRequests wallet={owner} rows={listings}/>}
      <div className="fc-band md-bar">
        <div className="fc-segmented" role="group" aria-label="Dashboard view">
          {(['Listings', 'Payouts', 'Best sellers'] as const).map((tab) => (
            <button key={tab} type="button" aria-pressed={view === tab} onClick={() => setView(tab)}>
              {tab}
            </button>
          ))}
        </div>
        <span className="md-bar-meta">
          {listings.length} {listings.length === 1 ? 'listing' : 'listings'} · {data.totalSalesCount}{' '}
          {data.totalSalesCount === 1 ? 'payout' : 'payouts'}
        </span>
      </div>
      {view === 'Best sellers' && (
        <section className="md-section md-history" aria-label="Best sellers">
          <div className="md-section-title">
            <h2>Best sellers by earnings</h2>
          </div>
          {activeBestSellerAssets.length > 1 && (
            <p className="md-console-note">
              XLM and USDC earnings are ranked and scaled separately.
            </p>
          )}
          {!activeBestSellerAssets.length ? (
            <div className="md-console">
              <div className="md-empty-console">
                <p>No settled sales yet.</p>
              </div>
            </div>
          ) : (
            <div className="md-best-groups">
              {activeBestSellerAssets.map((asset) => {
                const items = groupedBestSellers[asset]
                const peak = items.reduce((max, s) => {
                  const amount = BigInt(s.earnedStroops)
                  return amount > max ? amount : max
                }, 0n)
                return (
                  <div
                    key={asset}
                    className="md-best-group"
                    role="region"
                    aria-label={`Best sellers in ${asset}`}
                  >
                    <div className="md-best-group-head">
                      <h3>Testnet {asset}</h3>
                      <span className="md-bar-meta">
                        Top {items.length} {items.length === 1 ? 'recording' : 'recordings'}
                      </span>
                    </div>
                    <div className="md-console">
                      <table className="sp-table" aria-label={`Best sellers in ${asset}`}>
                        <thead>
                          <tr>
                            <th>Recording</th>
                            <th>Earnings</th>
                          </tr>
                        </thead>
                        <tbody>
                          {items.map((s) => {
                            const amount = BigInt(s.earnedStroops)
                            return (
                              <tr key={s.id}>
                                <td>
                                  <div className="mp-profile-row-main">
                                    <RecordingCover stem={s} />
                                    <div className="mp-profile-row-info">
                                      <strong>{s.title}</strong>
                                      <span className="sp-field-hint">
                                        {s.salesCount} {s.salesCount === 1 ? 'sale' : 'sales'}
                                      </span>
                                    </div>
                                  </div>
                                </td>
                                <td className="sp-mono">
                                  <div className="md-best-earnings">
                                    {peak > 0n && (
                                      <meter
                                        className="artist-sales"
                                        aria-label={`${s.title} ${asset} earnings relative to the top ${asset} seller`}
                                        min={0}
                                        max={100}
                                        value={meterPercent(amount, peak)}
                                      />
                                    )}
                                    <span className="md-best-amount">{formatAssetWithSymbol(s.earnedStroops, asset)}</span>
                                  </div>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>
      )}
      {view === 'Listings' && (
        <section className="md-section md-history md-listings" aria-label="Listings">
          <div className="md-section-bar">
            <div className="md-section-title">
              <h2>Listings</h2>
              <div className="md-status-summary">
                <span className="md-status-dot" data-tone="pass"><i aria-hidden="true" />{counts.Available} available</span>
                <span className="md-status-dot" data-tone="info"><i aria-hidden="true" />{counts.Scheduled} scheduled</span>
                <span className="md-status-dot" data-tone="warn"><i aria-hidden="true" />{counts.Expired} expired</span>
                <span className="md-status-dot"><i aria-hidden="true" />{counts.Unlisted} unlisted</span>
              </div>
            </div>
            <label className="md-expiry-filter">
              Listing expiry
              <select className="sp-input" value={days} onChange={(e) => windowDays(+e.target.value)}>
                <option value={0}>All listings</option>
                <option value={7}>Within 7 days</option>
                <option value={30}>Within 30 days</option>
              </select>
            </label>
          </div>
          {days > 0 && (
            <p className="md-console-note">
              Available through cutoff · {new Date((now + days * 86400) * 1000).toISOString()} · {visible.length}{' '}
              expiring
            </p>
          )}
          <p className="md-console-note">
            New prices, dates and allowed edits apply to future licenses. Completed purchases keep their signed terms.
          </p>
          <div className="md-console">
            {!listings.length ? (
              <div className="md-empty-console">
                <p>No recordings published for this wallet yet.</p>
                {owner && (
                  <a className="fc-btn fc-btn-primary fc-btn-sm" href="#publish">
                    Publish recording
                  </a>
                )}
              </div>
            ) : (
              <table className="sp-table">
                <thead>
                  <tr>
                    <th>Recording</th>
                    <th>Earned</th>
                    <th>Status</th>
                    {owner && <th>Manage</th>}
                  </tr>
                </thead>
                <tbody>
                  {listingsPage.items.map(({ stem, status }) => {
                    const stemAsset = assetSymbolFor(stem.grant)
                    return (
                    <tr key={stem.id}>
                      <td>
                        <div className="mp-profile-row-main">
                          <RecordingCover stem={stem} />
                          <div className="mp-profile-row-info">
                            <strong>{stem.title}</strong>
                            <small>Ends {formatUtcSeconds(stem.grant.validUntil)}</small>
                            <span className="sp-field-hint">
                              {isPreviewOnly(stem) ? 'Preview only' : formatAssetWithSymbol(stem.grant.minPrice, stemAsset)}
                              {stem.grant.payeeMuxId != null ? ` · W-routing ${stem.grant.payeeMuxId}` : ''}
                            </span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <div className="mp-profile-row-info">
                          <strong className="sp-mono">{formatAssetWithSymbol(stem.earnedStroops, stemAsset)}</strong>
                          <span className="sp-field-hint">
                            {stem.salesCount} {stem.salesCount === 1 ? 'sale' : 'sales'}
                          </span>
                        </div>
                      </td>
                      <td>
                        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                      </td>
                      {owner && (
                        <td>
                          {retiring === stem.id ? (
                            <div className="md-confirm">
                              <p>Stop future sales of {stem.title}? Existing licenses stay valid.</p>
                              <div className="sg-row">
                                <button className={secondary} disabled={busy} onClick={() => retire('')}>
                                  Cancel
                                </button>
                                <button
                                  className={primary}
                                  disabled={busy}
                                  onClick={() => void save(() => unlistStem(owner, stem.id, true, stem.grant.checkout === ARRANGEMENT_ASSETS.checkout))}
                                >
                                  {busy ? 'Unlisting…' : 'Confirm unlist'}
                                </button>
                              </div>
                              {error && <p role="alert">{error}</p>}
                            </div>
                          ) : (
                            <div className="sg-row md-actions">
                              {stem.active && (
                                <button
                                  className="fc-btn fc-btn-ghost fc-btn-icon fc-btn-sm"
                                  title="Unlist"
                                  aria-label="Unlist"
                                  disabled={busy}
                                  onClick={() => {
                                    retire(stem.id)
                                    edit(false)
                                    fail('')
                                  }}
                                >
                                  <IconTrash />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      )}
                    </tr>
                    )
                  })}
                </tbody>
              </table>
            )}
            {visible.length > 0 && (
              <div className="md-pagination-wrap">
                <Pagination
                  page={listingsPage.page}
                  pageSize={listingsPage.pageSize}
                  totalItems={listingsPage.totalItems}
                  onPageChange={listingsPage.setPage}
                  pageSizeOptions={[10, 25, 50]}
                  onPageSizeChange={listingsPage.setPageSize}
                  label="Listings pagination"
                  itemLabel={['listing', 'listings']}
                />
              </div>
            )}
          </div>
        </section>
      )}
      {view === 'Payouts' && owner && <ConfidentialPayout key={'conf-' + owner.account} wallet={owner} />}
      {view === 'Payouts' && <SalesHistory key={'sales-' + account} sales={sales} />}
      {owner && <MyReports key={owner.account} multi />}
    </>
  )
}
