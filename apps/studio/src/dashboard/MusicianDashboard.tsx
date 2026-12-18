import { useEffect, useState } from 'react'
import { Fingerprint, ListRowsSkeleton, SleevePrint, StatusBadge } from '@stemproof/ui'
import { getDashboard, issue, parts, unlistStem, updateMusicianProfile, type Dashboard } from '../catalog/api'
import { formatXlm } from '../orders/money'
import { useWallet } from '../wallet/WalletContext'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'

function SalesHistory({ sales }: Pick<Dashboard, 'sales'>) {
  return (
    <section className="fc-band sg-form md-history">
      <h2>Sales history</h2>
      {!sales.length ? <p className="sp-field-hint">Settled Testnet payments will appear here.</p> : (
        <table aria-label="Sales history">
          <thead><tr><th>Recording</th><th>Recorded</th><th>Transaction</th><th>Earned</th></tr></thead>
          <tbody>
            {sales.map(sale => (
              <tr key={sale.txHash + sale.stemId}>
                <td>
                  <details>
                    <summary>{sale.stemTitle}</summary>
                    <div className="mp-profile-row-info">
                      <span>Ledger {sale.ledger}</span>
                      <Fingerprint label="Order ID" value={sale.orderId} />
                      <Fingerprint label="Buyer wallet" value={sale.buyerWallet} />
                    </div>
                  </details>
                </td>
                <td><time dateTime={sale.createdAt}>{new Date(sale.createdAt).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time></td>
                <td>
                  <a href={'https://stellar.expert/explorer/testnet/tx/' + sale.txHash} target="_blank" rel="noreferrer"
                    aria-label={'View ' + sale.stemTitle + ' on Stellar Expert, ledger ' + sale.ledger}>
                    {sale.txHash.slice(0, 7)}…{sale.txHash.slice(-6)}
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

export function MusicianDashboard({ account }: { account: string | undefined }) {
  const { wallet, connectSession, busy: connecting } = useWallet()
  const owner = wallet?.account === account ? wallet : undefined
  const [data, setData] = useState<Dashboard>()
  const [revision, refresh] = useState(0)
  const [editing, edit] = useState(false)
  const [retiring, retire] = useState('')
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')

  useEffect(() => {
    if (!account) return
    let closed = false
    fail('')
    getDashboard(account).then(result => {
      if (!closed) setData(result)
    }).catch(e => { if (!closed) fail(issue(e)) })
    return () => { closed = true }
  }, [account, revision])

  async function save(action: () => Promise<void>) {
    wait(true)
    fail('')
    try {
      await action()
      edit(false)
      retire('')
      setData(undefined)
      refresh(n => n + 1)
    } catch (e) {
      fail(issue(e))
    } finally {
      wait(false)
    }
  }

  if (!account) return (
    <section className="fc-band sg-row">
      <p className="sp-field-hint">Connect your payout wallet to see your listings and sales.</p>
      <button className={secondary} disabled={connecting} onClick={() => void connectSession()}>
        {connecting ? 'Activating…' : 'Use Testnet wallet'}
      </button>
    </section>
  )
  if (!data) return (
    <section className="fc-band sg-row">
      {error ? <>
        <p role="alert">{error}</p>
        <button className={secondary} onClick={() => refresh(n => n + 1)}>Retry</button>
      </> : <ListRowsSkeleton rows={3} label="Loading dashboard…" />}
    </section>
  )

  const { profile, listings, bestSellers, sales } = data
  const active = listings.filter(s => s.active).length
  return (
    <>
      <section className="fc-band sg-form">
        <div className="sg-row md-heading">
          <h2>{profile.displayName}</h2>
          {owner ? (
            <button className={secondary} disabled={busy} aria-expanded={editing}
              onClick={() => { edit(!editing); retire(''); fail('') }}>
              {editing ? 'Cancel' : 'Edit profile'}
            </button>
          ) : <Fingerprint label="Payout wallet" value={account} />}
        </div>
        {editing && owner && (
          <form className="sg-form md-editor" onSubmit={e => {
            e.preventDefault()
            const fields = new FormData(e.currentTarget)
            const genres = [...new Set(String(fields.get('genres')).split(',').map(g => g.trim()).filter(Boolean))]
            if (genres.length > 8 || genres.some(g => g.length > 40)) {
              fail('Enter up to eight genres, each 40 characters or fewer.')
              return
            }
            void save(() => updateMusicianProfile(owner, {
              displayName: String(fields.get('name')).trim(), bio: String(fields.get('bio')).trim(), genres,
            }))
          }}>
            <label>Display name<input name="name" required pattern=".*\S.*" maxLength={120} defaultValue={profile.displayName} /></label>
            <label>Genres, separated by commas<input name="genres" defaultValue={profile.genres.join(', ')} /></label>
            <label>Public bio<input name="bio" maxLength={500} defaultValue={profile.bio} /></label>
            <div className="sg-row">
              <button className={primary} disabled={busy}>{busy ? 'Saving…' : 'Save profile'}</button>
              {error && <p role="alert">{error}</p>}
            </div>
          </form>
        )}
        <dl className="md-totals">
          <div><dt>Testnet earnings</dt><dd>{formatXlm(data.totalEarnedStroops)} XLM</dd></div>
          <div><dt>Sales</dt><dd>{data.totalSalesCount}</dd></div>
          {bestSellers.length > 0 && <div className="md-best">
            <dt>Best sellers by earnings</dt>
            {bestSellers.map(s => <dd key={s.id}><span>{s.title}</span><span>{formatXlm(s.earnedStroops)} XLM</span></dd>)}
          </div>}
        </dl>
      </section>
      <section className="fc-band sg-form md-listings">
        <div className="sg-row md-heading">
          <h2>Listings</h2>
          <span className="sp-field-hint">{active} active · {listings.length - active} unlisted</span>
        </div>
        {!listings.length && <p className="sp-field-hint">No recordings published for this wallet yet.</p>}
        {listings.map(stem => (
          <article key={stem.id} className="md-listing">
            <div className="mp-profile-row-main">
              <SleevePrint id={stem.grant.source} />
              <div className="mp-profile-row-info">
                <strong>{stem.title}</strong>
                <span className="sp-field-hint">{parts[stem.grant.slot]} · {formatXlm(stem.grant.minPrice)} XLM</span>
              </div>
            </div>
            <div className="mp-profile-row-info">
              <strong>{formatXlm(stem.earnedStroops)} XLM</strong>
              <span className="sp-field-hint">{stem.salesCount} {stem.salesCount === 1 ? 'sale' : 'sales'}</span>
            </div>
            <StatusBadge tone={stem.active ? 'pass' : 'neutral'}>{stem.active ? 'Active' : 'Unlisted'}</StatusBadge>
            {owner && (retiring === stem.id ? (
              <div className="md-confirm">
                <p>Stop future sales of {stem.title}? Existing licenses stay valid.</p>
                <div className="sg-row">
                  <button className={secondary} disabled={busy} onClick={() => retire('')}>Cancel</button>
                  <button className={primary} disabled={busy} onClick={() => void save(() => unlistStem(owner, stem.id))}>
                    {busy ? 'Unlisting…' : 'Confirm unlist'}
                  </button>
                </div>
                {error && <p role="alert">{error}</p>}
              </div>
            ) : (
              <div className="sg-row md-actions">
                {stem.active && <button className="fc-btn fc-btn-ghost fc-btn-sm" disabled={busy}
                  onClick={() => { retire(stem.id); edit(false); fail('') }}>Unlist</button>}
                <a className={secondary} href={'#publish?replaces=' + stem.id}>Publish updated version</a>
              </div>
            ))}
          </article>
        ))}
      </section>
      <SalesHistory sales={sales} />
    </>
  )
}
