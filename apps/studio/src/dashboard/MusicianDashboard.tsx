import { MyReports } from '../catalog/MyReports'
import { saveEvidence } from '@stemproof/ui'
import { payouts, payoutCsv } from './payouts'
import { RecordingCover } from '../catalog/RecordingCover'
import { useEffect, useState } from 'react'
import {
  SoundField,
  IconWallet,
  IconEdit,
  IconTrash,
  IconExternalLink,
  Fingerprint,
  ListRowsSkeleton,
  StatusBadge,
} from '@stemproof/ui'
import {
  getDashboard,
  isPreviewOnly,
  issue,
  parts,
  unlistStem,
  updateMusicianProfile,
  type Dashboard,
  type Listing,
} from '../catalog/api'
import { formatXlm } from '../orders/money'
import { useWallet } from '../wallet/WalletContext'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'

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
  const [from, start] = useState('')
  const [to, end] = useState('')
  const { sales, total, transactions, trend } = payouts(rows, recording, from, to)
  const peak = trend.reduce((m, [, x]) => (x.amount > m ? x.amount : m), 1n)
  return (
    <section className="fc-band sg-form md-history">
      <h2>Sales history</h2>
      <div className="flex flex-wrap gap-2">
        <label style={{ minWidth: 0 }}>
          Recording
          <select
            className="sp-input"
            style={{ maxWidth: '100%' }}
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
      <p role="status">
        {formatXlm(total)} Testnet XLM · {sales.length} {sales.length === 1 ? 'payout' : 'payouts'} · {transactions}{' '}
        {transactions === 1 ? 'transaction' : 'transactions'}
      </p>
      <button
        className={secondary}
        disabled={!sales.length}
        onClick={() => saveEvidence('testnet-payouts.csv', payoutCsv(sales), 'text/csv;charset=utf-8')}
      >
        Export payouts CSV
      </button>
      {!!trend.length && (
        <details>
          <summary>Monthly earnings by recording · UTC</summary>
          <table className="sp-table md-trend" aria-label="Monthly earnings in Testnet XLM">
            <thead>
              <tr>
                <th>Month</th>
                <th>Recording</th>
                <th>Payouts</th>
                <th>XLM</th>
              </tr>
            </thead>
            <tbody>
              {trend.map(([id, x]) => (
                <tr key={id}>
                  <td>{x.month}</td>
                  <td>
                    {x.name} · {id.slice(8, 16)}
                  </td>
                  <td>
                    {x.count} {x.count === 1 ? 'payout' : 'payouts'}
                  </td>
                  <td>
                    {formatXlm(x.amount)} XLM
                    <div className="md-earning-bar" aria-hidden>
                      <span style={{ width: Number((x.amount * 10000n) / peak) / 100 + '%' }} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {!sales.length ? (
        <p className="sp-field-hint">
          {rows.length ? 'No payouts match these filters.' : 'Settled Testnet payments will appear here.'}
        </p>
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
            {sales.map((sale) => (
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
                <td>{formatXlm(sale.priceStroops)} XLM</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

export function MusicianDashboard({
  account,
  multi,
  setMulti,
}: {
  account: string | undefined
  multi: boolean
  setMulti: (value: boolean) => void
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
    getDashboard(account, multi)
      .then((result) => {
        if (!closed) setData(result)
      })
      .catch((e) => {
        if (!closed) fail(issue(e))
      })
    return () => {
      closed = true
    }
  }, [account, revision, multi])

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

  const { profile, listings, bestSellers, sales } = data
  const highest = bestSellers.reduce((max, s) => Math.max(max, Number(s.earnedStroops)), 0)
  const statuses = listings.map((stem) => ({ stem, status: listingStatus(stem, now) }))
  const counts = { Available: 0, Scheduled: 0, Expired: 0, Unlisted: 0 }
  const visible = statuses.filter(
    ({ stem, status }) =>
      !days || (status.label === 'Available' && Number(stem.grant.validUntil) <= now + days * 86400),
  )
  for (const item of statuses) counts[item.status.label]++
  return (
    <>
      <section className="sp-card sg-form artist-panel">
        <div className="fc-segmented md-catalog" role="group" aria-label="Catalog">
          {['Three-part catalog', 'Multitrack catalog'].map((label, i) => (
            <button
              key={label}
              aria-pressed={multi === Boolean(i)}
              disabled={busy}
              onClick={() => {
                if (multi !== Boolean(i)) {
                  retire('')
                  setData(undefined)
                  setMulti(Boolean(i))
                }
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="sg-row md-heading">
          <div className="artist-id">
            <span aria-hidden="true">{Array.from(profile.displayName.trim())[0]?.toUpperCase()}</span>
            <div>
              <h2>{profile.displayName}</h2>
              {profile.genres.length > 0 && <p className="sp-field-hint">{profile.genres.join(' · ')}</p>}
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
        )}
        <dl className="md-totals">
          <div>
            <dt>Testnet earnings</dt>
            <dd>{formatXlm(data.totalEarnedStroops)} XLM</dd>
          </div>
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
      <div className="fc-band md-switch">
        <div className="fc-segmented" role="group" aria-label="Dashboard view">
          {(['Listings', 'Payouts', 'Best sellers'] as const).map((tab) => (
            <button key={tab} aria-pressed={view === tab} onClick={() => setView(tab)}>
              {tab}
            </button>
          ))}
        </div>
      </div>
      {view === 'Best sellers' && (
        <section className="fc-band md-history">
          <h2>Best sellers by earnings</h2>
          {!bestSellers.length ? (
            <p className="sp-field-hint">No settled sales yet.</p>
          ) : (
            <table className="sp-table">
              <thead>
                <tr>
                  <th>Recording</th>
                  <th>Earnings</th>
                </tr>
              </thead>
              <tbody>
                {bestSellers.map((s) => (
                  <tr key={s.id}>
                    <td>
                      <div className="mp-profile-row-main">
                        <RecordingCover stem={s} />
                        {s.title}
                      </div>
                    </td>
                    <td className="sp-mono">
                      {highest > 0 && (
                        <meter
                          className="artist-sales"
                          aria-label={s.title + ' earnings relative to the top seller'}
                          value={Number(s.earnedStroops)}
                          max={highest}
                        />
                      )}
                      {formatXlm(s.earnedStroops)} XLM
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      {view === 'Listings' && (
        <section className="fc-band sg-form md-history md-listings">
          <div className="sg-row md-heading">
            <h2>Listings</h2>
            <span className="sp-field-hint">
              {counts.Available} available · {counts.Scheduled} scheduled · {counts.Expired} expired ·{' '}
              {counts.Unlisted} unlisted
            </span>
          </div>
          <label>
            Listing expiry
            <select className="sp-input" value={days} onChange={(e) => windowDays(+e.target.value)}>
              <option value={0}>All listings</option>
              <option value={7}>Within 7 days</option>
              <option value={30}>Within 30 days</option>
            </select>
          </label>
          {days > 0 && (
            <p>
              Available through cutoff · {new Date((now + days * 86400) * 1000).toISOString()} · {visible.length}{' '}
              expiring
            </p>
          )}
          <p className="sp-field-hint">
            New prices, dates and allowed edits apply to future licenses. Completed purchases keep their signed terms.
          </p>
          {!listings.length && <p className="sp-field-hint">No recordings published for this wallet yet.</p>}
          {!!listings.length && (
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
                {visible.map(({ stem, status }) => (
                  <tr key={stem.id}>
                    <td>
                      <div className="mp-profile-row-main">
                        <RecordingCover stem={stem} />
                        <div className="mp-profile-row-info">
                          <strong>{stem.title}</strong>
                          <small>Ends {new Date(Number(stem.grant.validUntil) * 1000).toISOString()}</small>
                          <span className="sp-field-hint">
                            {multi ? 'Multitrack' : parts[stem.grant.slot]} ·{' '}
                            {isPreviewOnly(stem) ? 'Preview only' : formatXlm(stem.grant.minPrice) + ' XLM'}
                          </span>
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="mp-profile-row-info">
                        <strong className="sp-mono">{formatXlm(stem.earnedStroops)} XLM</strong>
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
                                onClick={() => void save(() => unlistStem(owner, stem.id, multi))}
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
                            {!multi && (
                              <a
                                className={secondary + ' fc-btn-icon'}
                                title="Publish updated version"
                                aria-label="Publish updated version"
                                href={'#publish?replaces=' + stem.id}
                              >
                                <IconEdit />
                              </a>
                            )}
                          </div>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
      {view === 'Payouts' && <SalesHistory key={account + String(multi)} sales={sales} />}
      {owner && <MyReports key={owner.account + String(multi)} multi={multi} />}
    </>
  )
}
