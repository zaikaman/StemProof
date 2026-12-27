import { useEffect, useState } from 'react'
import {
  IconArrowLeft,
  IconClock,
  IconDownload,
  IconEdit,
  IconInfo,
  IconPlus,
  IconRefresh,
  IconWallet,
  Pagination,
  SleevePrint,
  StatusBadge,
  StudioHeading,
  ViewTabs,
  reviewStatus,
  usePagination,
  type ProducerReview,
} from '@stemproof/ui'
import { duration } from '../audio/arrange'
import { listProducerReviews } from '../catalog/api'
import { validateBrief } from '../catalog/brief'
import { formats } from '../catalog/editions'
import { assetSymbolFor } from '../catalog/rules'
import { formatAssetWithSymbol, formatXlm } from '../orders/money'
import { Overview } from '../timeline/Overview'
import { fresh, projectWriter } from '../timeline/projects'
import { useWallet } from '../wallet/WalletContext'
import { CampaignSmartAccountDialog } from './CampaignSmartAccount'
import { PlanForm } from './CampaignPlanForm'
import { CampaignReviewComments, PayoutSplit } from './CampaignPrimitives'
import { delivery, payments, type Campaign } from './campaign'
import { campaignReport, safeParseXlm } from './campaignReport'
import {
  date,
  deliveryStatusTone,
  json,
  orderStateTone,
  primary,
  reviewTone,
  rightsTone,
  secondary,
  views,
  type CampaignData,
} from './campaignViewHelpers'

export function CampaignWorkspace({
  scope,
  campaign: c,
  downloads,
}: {
  scope: string
  campaign: Campaign
  downloads: CampaignData['downloads']
}) {
  const { wallet, setPickerOpen } = useWallet()
  const [view, show] = useState('Overview')
  const [editing, edit] = useState(false)
  const [adding, add] = useState(false)
  const [snapshot, setSnapshot] = useState<{ reviews: ProducerReview[]; checked: number }>()
  const reviews = snapshot?.reviews
  const [busy, wait] = useState(false)
  const [error, fail] = useState('')
  const [now, tick] = useState(Date.now)
  useEffect(() => {
    if (!c.orders.length && !c.accounts?.length) return
    const timer = setInterval(() => tick(Date.now()), c.orders.length ? 1000 : 15000)
    return () => clearInterval(timer)
  }, [c.orders.length, c.accounts?.length])
  const { brief, orders, mixes, plan } = c
  const roots = mixes.filter((m) => !m.parent)
  const { spent, payees, passkeySpent, usdc, wallets } = payments(orders, c.accounts)
  const budget = safeParseXlm(plan?.budget)
  const overBudget = budget !== undefined && spent > budget
  const purchases = orders.map((o) => ({ o, ...delivery(o, brief, reviews, now / 1000) }))
  const rows = purchases.flatMap(row => [
    { ...row, format: '' },
    ...(row.o.cuts ?? []).map(cut => {
      const o = { ...row.o, editionDigest: cut.editionDigest, masterDigest: cut.masterDigest }
      return { o, format: formats[cut.format], ...delivery(o, brief, reviews, now / 1000) }
    }),
  ])
  const matched =
    reviews?.filter((r) =>
      r.txHash
        ? rows.some(({ o }) => o.txHash === r.txHash && o.editionDigest === r.editionDigest)
        : !r.campaignId &&
          r.versions.some((v) =>
            roots.some(
              (m) => v.sourceProject === m.id && r.campaignLabel === (m.licensing.brief?.label ?? m.licensing.campaign),
            ),
          ),
    ) ?? []
  const events = [
    ...(plan ? [{ at: plan.updated, text: 'Campaign plan saved' }] : []),
    ...mixes.map((m) => ({ at: m.updated, text: (m.parent ? 'Version saved · ' : 'Last mix edit · ') + m.name })),
    ...orders.map((o) => ({ at: o.created, text: 'Checkout · ' + o.txHash + ' · ' + o.state })),
    ...downloads
      .filter((d) => orders.some((o) => o.txHash === d.txHash))
      .map((d) => ({ at: d.at, text: 'Download requested · ' + d.name + ' · ' + d.txHash.slice(0, 12) })),
    ...matched.flatMap((r) =>
      (r.decisions ?? []).map((d) => ({
        at: Date.parse(d.decidedAt),
        text: r.projectTitle + ' · ' + reviewStatus[d.status],
      })),
    ),
  ].sort((a, b) => b.at - a.at)
  const payeeEntries = [
    ...Array.from(payees, ([addr, total]) => ({ addr, total, symbol: 'XLM' as const })),
    ...Array.from(usdc.payees, ([addr, total]) => ({ addr, total, symbol: 'USDC' as const })),
  ]
  const wsResetKey = `${c.id}|${view}`
  const mixesPage = usePagination(roots, { defaultPageSize: 10, resetKey: wsResetKey })
  const ordersPage = usePagination(rows, { defaultPageSize: 10, resetKey: wsResetKey })
  const payeesPage = usePagination(payeeEntries, { defaultPageSize: 10, resetKey: wsResetKey })
  const breakdownsPage = usePagination(orders, { defaultPageSize: 10, resetKey: wsResetKey })
  const reviewsPage = usePagination(matched, { defaultPageSize: 10, resetKey: wsResetKey })
  const rightsPage = usePagination(purchases, { defaultPageSize: 10, resetKey: wsResetKey })
  const eventsPage = usePagination(events, { defaultPageSize: 20, resetKey: wsResetKey })

  async function run(fn: () => Promise<void>, message: string) {
    wait(true)
    fail('')
    try {
      await fn()
    } catch {
      fail(message)
    } finally {
      wait(false)
    }
  }
  function refreshReviews() {
    if (!wallet) return
    void run(async () => {
      setSnapshot(undefined)
      setSnapshot({ reviews: await listProducerReviews(wallet), checked: Date.now() })
    }, 'Could not load reviews. Check wallet access and retry.')
  }
  function exportEvidence() {
    json('campaign-' + c.id.slice(0, 12) + '.json', campaignReport(c, spent, events, snapshot?.checked, matched))
  }

  return (
    <>
      <StudioHeading
        title={brief.label}
        actions={
          <div className="cp-tools">
            <a className={secondary} href="#campaigns">
              <IconArrowLeft size={14} />
              All campaigns
            </a>
            {wallet ? (
              <button className={secondary} disabled={!orders.length} onClick={exportEvidence}>
                <IconDownload size={14} />
                Export evidence
              </button>
            ) : (
              location.protocol !== 'file:' && (
                <button className={secondary} onClick={() => setPickerOpen(true)}>
                  <IconWallet size={14} />
                  Connect paying wallet
                </button>
              )
            )}
            <button className={primary} aria-expanded={adding} onClick={() => add(!adding)}>
              <IconPlus size={14} />
              New mix
            </button>
          </div>
        }
      >
        <p className="cp-heading-meta">
          <span className="cp-id-pill">Campaign {c.id.slice(0, 8)}</span>
          <span className="cp-id-pill">Recipient {brief.recipientId.slice(0, 8)}</span>
          <span className="cp-meta-icon">
            <IconClock size={13} />
            {brief.useAt ? 'Intended use ' + date(+brief.useAt * 1000) : 'Use date set at checkout'}
          </span>
        </p>
      </StudioHeading>

      <div className="fc-band cp-bar">
        <ViewTabs
          label="Campaign sections"
          className="cp-tabs"
          views={views}
          value={view}
          onChange={show}
          panel="campaign-panel"
        />
        {snapshot && (
          <div className="cp-bar-status">
            <span className="cp-count">Decisions checked {date(snapshot.checked)}. Refresh before delivery.</span>
          </div>
        )}
      </div>

      {(error || !wallet || adding) && (
        <div className="cp-feedback">
          {error && (
            <p className="sp-alert sp-alert-fail" role="alert">
              {error}
            </p>
          )}
          {!wallet && (
            <p className="cp-notice">
              <IconWallet size={14} />
              <span>Connect the paying wallet to include purchases, expenditure and reviews.</span>
            </p>
          )}
          {adding && (
            <form
              className="cp-card cp-form cp-new-mix"
              onSubmit={(e) => {
                e.preventDefault()
                const name = String(new FormData(e.currentTarget).get('name')).trim()
                if (!name) return fail('Name the mix.')
                void run(async () => {
                  const mix = fresh()
                  mix.name = name
                  mix.licensing = brief.useAt
                    ? { ...mix.licensing, brief: validateBrief(brief) }
                    : { ...mixes[0]!.licensing }
                  await projectWriter()(mix)
                  location.hash = '#studio?project=' + mix.id
                }, 'Could not save this mix. Check browser storage and retry.')
              }}
            >
              <div className="cp-new-mix-row">
                <label className="cp-field">
                  <span>Deliverable name</span>
                  <input required className="sp-input" name="name" maxLength={100} placeholder="e.g. 30s Brand Film" />
                </label>
                <div className="cp-tools">
                  <button type="button" className={secondary} onClick={() => add(false)}>
                    Cancel
                  </button>
                  <button className={primary} disabled={busy}>
                    Create in Studio
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      )}

      <div className="cp-workspace" role="tabpanel" id="campaign-panel" aria-label={view}>
        {view === 'Overview' && (
          <div className="cp-summary">
            <section className="cp-card cp-bento">
              <div className="cp-bento-head">
                <h3>Music budget</h3>
                {!wallet ? (
                  <StatusBadge tone="neutral">Wallet offline</StatusBadge>
                ) : budget === undefined ? (
                  <StatusBadge tone="neutral">Budget unset</StatusBadge>
                ) : overBudget ? (
                  <StatusBadge tone="fail">Over budget</StatusBadge>
                ) : (
                  <StatusBadge tone="pass">Within budget</StatusBadge>
                )}
              </div>
              <strong className="cp-figure">
                {wallet ? formatXlm(spent) + ' / ' : ''}
                {plan?.budget || 'Unset'} XLM
              </strong>
              {wallet && budget !== undefined && (
                <div className="cp-meter-wrap">
                  <progress
                    className="cp-meter"
                    data-over={String(overBudget)}
                    aria-label="Music budget used"
                    value={Number(spent)}
                    max={Number(budget) || 1}
                  />
                  <p className={overBudget ? 'cp-meter-caption cp-over' : 'cp-meter-caption'}>
                    {formatXlm(overBudget ? spent - budget : budget - spent)} XLM{' '}
                    {overBudget ? 'over budget' : 'remaining'}
                  </p>
                </div>
              )}
              <p className="cp-bento-foot">
                {wallet ? passkeySpent > 0n
                  ? `${formatXlm(passkeySpent)} XLM via passkey · ${formatXlm(spent - passkeySpent)} XLM via Studio`
                  : wallets.size + ' paid wallets · Stellar Testnet' : 'Expenditure unavailable'}
              </p>
              {wallet && c.accounts?.some(a => !a.budgetCheckedAt || now - a.budgetCheckedAt > 120000) &&
                <p className="cp-muted" role="status">Showing saved passkey totals. Checking Stellar Testnet when online.</p>}
              {wallet && usdc.spent > 0n && <p>{formatAssetWithSymbol(usdc.spent, 'USDC')} settled separately from the XLM budget.</p>}
              {wallet && <PayoutSplit payees={payees} />}
              <div className="cp-tools" style={{ marginTop: 10 }}>
                <CampaignSmartAccountDialog campaignId={c.id} campaignLabel={brief.label} />
              </div>
            </section>

            <section className="cp-card cp-bento">
              <div className="cp-bento-head">
                <h3>Client requirements</h3>
                <div className="cp-tools">
                  <button className={secondary} aria-expanded={editing} onClick={() => edit(!editing)}>
                    <IconEdit size={13} />
                    Edit plan
                  </button>
                  {brief.useAt && (
                    <button className={secondary} onClick={() => json('brief.json', validateBrief(brief))}>
                      <IconDownload size={13} />
                      Download brief
                    </button>
                  )}
                </div>
              </div>
              <div className="cp-notes-box">
                <p className={plan?.requirements ? 'cp-notes' : 'cp-notes cp-muted'}>
                  {plan?.requirements || 'No requirements saved.'}
                </p>
              </div>
            </section>
          </div>
        )}

        {editing && view === 'Overview' && <PlanForm scope={scope} current={c} done={() => edit(false)} />}

        {(view === 'Overview' || view === 'Deliverables') && (
          <section className="cp-console" aria-label="Deliverables">
            <div className="cp-console-head">
              <div className="cp-console-title">
                <h2>Deliverables</h2>
                <span className="cp-id-pill">
                  {roots.length} {roots.length === 1 ? 'mix' : 'mixes'} · {rows.length}{' '}
                  {rows.length === 1 ? 'edition' : 'editions'}
                </span>
              </div>
              {wallet && (
                <button className={secondary} disabled={busy} onClick={refreshReviews}>
                  <IconRefresh size={14} />
                  Check reviews
                </button>
              )}
            </div>

            {!roots.length && !orders.length && (
              <div className="cp-empty-panel">
                <p>Start a mix for each cut. Studio will attach this brief.</p>
              </div>
            )}

            {mixesPage.items.map((m) => {
              const versionCount = mixes.filter((v) => v.parent === m.id).length
              const trackCount = m.session.tracks.length
              const clipCount = m.session.clips.length
              const localCount = m.session.sources.filter((s) => !s.listing).length
              const secs = duration(m.session) / 48000
              return (
                <div className="cp-row cp-mix-row" key={m.id}>
                  <div className="cp-row-art" aria-hidden="true">
                    <SleevePrint id={m.session.sources[0]?.id ?? m.id} />
                  </div>
                  <div className="cp-row-id">
                    <div className="cp-row-title-line">
                      <strong className="cp-row-title">{m.name}</strong>
                      <StatusBadge tone={m.archivedAt ? 'neutral' : 'pass'}>
                        {m.archivedAt ? 'Archived' : 'Working mix'}
                      </StatusBadge>
                      {localCount > 0 && (
                        <StatusBadge tone="warn">
                          {localCount === 1 ? '1 local' : `${localCount} local`}
                        </StatusBadge>
                      )}
                    </div>
                    <div className="cp-row-meta">
                      <span className="cp-id-pill">
                        {versionCount} {versionCount === 1 ? 'version' : 'versions'}
                      </span>
                      <span>
                        {m.session.sources.length === 1 ? '1 recording' : `${m.session.sources.length} recordings`}
                      </span>
                      <span className="cp-meta-icon">
                        <IconClock size={12} />
                        {date(m.updated)}
                      </span>
                    </div>
                  </div>
                  <div className="cp-timeline" aria-hidden="true">
                    {clipCount > 0 ? (
                      <div className="cp-timeline-lane">
                        <Overview session={m.session} />
                      </div>
                    ) : (
                      <div className="cp-timeline-empty">Empty timeline</div>
                    )}
                    <div className="cp-timeline-foot">
                      <span>
                        {trackCount === 1 ? '1 track' : `${trackCount} tracks`} ·{' '}
                        {clipCount === 1 ? '1 clip' : `${clipCount} clips`}
                      </span>
                      <span>{secs > 0 ? `${secs.toFixed(1)}s` : '0.0s'}</span>
                    </div>
                  </div>
                  <div className="cp-row-end">
                    <a className={secondary} href={m.archivedAt ? '#projects' : '#studio?project=' + m.id}>
                      {m.archivedAt ? 'Projects' : 'Open mix'}
                    </a>
                  </div>
                </div>
              )
            })}
            <div className="cp-pagination-wrap">
              <Pagination
                compact
                page={mixesPage.page}
                pageSize={mixesPage.pageSize}
                totalItems={mixesPage.totalItems}
                onPageChange={mixesPage.setPage}
                pageSizeOptions={[10, 25, 50]}
                onPageSizeChange={mixesPage.setPageSize}
                label="Campaign mixes pagination"
                itemLabel={['mix', 'mixes']}
              />
            </div>

            {!!orders.length && (
              <>
                <div className="cp-subhead">
                  <h3>Purchased editions</h3>
                  <span className="cp-id-pill">
                    {rows.length} {rows.length === 1 ? 'edition' : 'editions'}
                  </span>
                </div>
                {ordersPage.items.map(({ o, format, rights, review, status }) => {
                  const statusTone = deliveryStatusTone(status)
                  const orderTotal = o.order.purchase.items.reduce((sum, i) => sum + BigInt(i.price), 0n)
                  return (
                    <div className="cp-row cp-order-row" data-status={statusTone} key={o.editionDigest ?? o.txHash}>
                      <div className="cp-row-art cp-row-art-sm" aria-hidden="true">
                        <SleevePrint id={o.editionDigest ?? o.digest ?? o.txHash} />
                      </div>
                      <div className="cp-row-id">
                        <div className="cp-row-title-line">
                          <strong className="cp-row-title">
                            {format || mixes.find((m) => m.id === o.projectId)?.name || o.brief.label}
                          </strong>
                          <StatusBadge tone={reviewTone(review)}>{review}</StatusBadge>
                          <StatusBadge tone={rightsTone(rights)}>{rights}</StatusBadge>
                        </div>
                        <div className="cp-row-meta">
                          <span className="cp-id-pill">Edition {(o.editionDigest ?? o.txHash).slice(0, 8)}</span>
                          <span className="cp-mono">{format ? 'Same purchase' : formatAssetWithSymbol(orderTotal, assetSymbolFor(o.order.purchase))}</span>
                          <span>{o.ids.length === 1 ? '1 recording' : `${o.ids.length} recordings`}</span>
                        </div>
                      </div>
                      <div className="cp-row-end">
                        <a
                          className={secondary + ' cp-status-link'}
                          data-tone={statusTone}
                          href={'#studio?orders=' + o.txHash}
                        >
                          {status} · Files
                        </a>
                      </div>
                    </div>
                  )
                })}
                <div className="cp-pagination-wrap">
                  <Pagination
                    compact
                    page={ordersPage.page}
                    pageSize={ordersPage.pageSize}
                    totalItems={ordersPage.totalItems}
                    onPageChange={ordersPage.setPage}
                    pageSizeOptions={[10, 25, 50]}
                    onPageSizeChange={ordersPage.setPageSize}
                    label="Purchased editions pagination"
                    itemLabel={['edition', 'editions']}
                  />
                </div>
                <p className="cp-console-foot">
                  <IconInfo size={14} />
                  <span>
                    Ready applies only to the purchased edition with local evidence, current rights and recorded
                    approval. Verify the final WAV independently.
                  </span>
                </p>
              </>
            )}
          </section>
        )}

        {view === 'Music' && (
          <div className="cp-stack">
            <div className="cp-section-head">
              <h2>Contributor payments</h2>
              <p className="cp-muted">
                Settled purchases only. Multiple recordings can pay the same wallet. Network fees excluded.
              </p>
            </div>

            <section className="cp-console" aria-label="Contributor totals">
              {!wallets.size ? (
                <div className="cp-empty-panel">
                  <p>{passkeySpent > 0n ? 'Passkey spending is included in the budget. See Supervisor for individual receipts.' : 'No paid contributors in this view.'}</p>
                </div>
              ) : (
                <>
                  {payeesPage.items.map(({ addr, total, symbol }) => (
                    <div className="cp-row cp-payee-row" key={symbol + addr}>
                      <code className="cp-wallet-code">{addr}</code>
                      <strong className="cp-amount-pass">{formatAssetWithSymbol(total, symbol)}</strong>
                    </div>
                  ))}
                  <div className="cp-pagination-wrap">
                    <Pagination
                      compact
                      page={payeesPage.page}
                      pageSize={payeesPage.pageSize}
                      totalItems={payeesPage.totalItems}
                      onPageChange={payeesPage.setPage}
                      pageSizeOptions={[10, 25, 50]}
                      onPageSizeChange={payeesPage.setPageSize}
                      label="Contributors pagination"
                      itemLabel={['wallet', 'wallets']}
                    />
                  </div>
                </>
              )}
            </section>

            {breakdownsPage.items.map((o) => (
              <article className="cp-console cp-order-breakdown" key={o.txHash}>
                <div className="cp-console-head">
                  <div className="cp-console-title">
                    <StatusBadge tone={orderStateTone(o.state)}>{o.state}</StatusBadge>
                    <code className="cp-mono cp-muted">{o.txHash.slice(0, 12)}</code>
                  </div>
                </div>
                {o.order.purchase.items.map((i, n) => (
                  <div className="cp-row cp-item-row" key={i.slot}>
                    <div className="cp-row-id">
                      <strong className="cp-row-title">{o.titles?.[n] || o.ids[n]}</strong>
                      <span className="cp-muted">{o.artists?.[n]}</span>
                    </div>
                    <code className="cp-wallet-code">{i.payee}</code>
                    <span className="cp-metric cp-amount-mono">{formatAssetWithSymbol(i.price, assetSymbolFor(o.order.purchase))}</span>
                  </div>
                ))}
              </article>
            ))}
            <Pagination
              page={breakdownsPage.page}
              pageSize={breakdownsPage.pageSize}
              totalItems={breakdownsPage.totalItems}
              onPageChange={breakdownsPage.setPage}
              pageSizeOptions={[10, 25, 50]}
              onPageSizeChange={breakdownsPage.setPageSize}
              label="Order payment breakdowns pagination"
              itemLabel={['order', 'orders']}
            />
          </div>
        )}

        {view === 'Reviews' && (
          <div className="cp-stack">
            <div className="cp-section-head cp-section-head-split">
              <div>
                <h2>Client reviews</h2>
                <p className="cp-muted" role="status">
                  {!reviews
                    ? 'Authorize a refresh to check client decisions and open comments.'
                    : matched.length + ' matching review links'}
                </p>
              </div>
              {wallet && (
                <button className={secondary} disabled={busy} onClick={refreshReviews}>
                  <IconRefresh size={14} />
                  Refresh reviews
                </button>
              )}
            </div>

            {reviewsPage.items.map((r) => {
              const openComments = r.comments.filter((k) => !k.resolved)
              return (
                <article className="cp-card cp-review-card" key={r.id}>
                  <div className="cp-bento-head">
                    <h3>{r.projectTitle}</h3>
                    <StatusBadge tone={reviewTone(reviewStatus[r.status])}>{reviewStatus[r.status]}</StatusBadge>
                  </div>
                  <div className="cp-review-meta">
                    <span className="cp-id-pill">
                      {r.txHash
                        ? 'Purchased edition · ' + r.txHash.slice(0, 12)
                        : 'Draft feedback · Matched by project and label only'}
                    </span>
                    <span className="cp-muted">
                      {r.revoked ? 'Revoked' : date(Date.parse(r.expiresAt)) + ' expiry'}
                      {r.decisionAuthor ? ' · ' + r.decisionAuthor : ''}
                      {r.decisionNote ? ' ' + r.decisionNote : ''}
                    </span>
                  </div>
                  <p className="cp-comment-count">
                    {openComments.length} open {openComments.length === 1 ? 'comment' : 'comments'}
                  </p>
                  <CampaignReviewComments review={r} comments={openComments} />
                </article>
              )
            })}
            <Pagination
              page={reviewsPage.page}
              pageSize={reviewsPage.pageSize}
              totalItems={reviewsPage.totalItems}
              onPageChange={reviewsPage.setPage}
              pageSizeOptions={[10, 25, 50]}
              onPageSizeChange={reviewsPage.setPageSize}
              label="Client reviews pagination"
              itemLabel={['review', 'reviews']}
            />
          </div>
        )}

        {view === 'Rights' && (
          <div className="cp-stack">
            <div className="cp-section-head">
              <h2>License windows</h2>
              <p className="cp-muted">Identifiers bound to this campaign brief and its purchased editions.</p>
            </div>

            <div className="cp-id-strip">
              <div className="cp-id-cell">
                <span className="cp-id-label">Campaign ID</span>
                <code className="cp-wallet-code">{brief.campaignId}</code>
              </div>
              <div className="cp-id-cell">
                <span className="cp-id-label">Recipient ID</span>
                <code className="cp-wallet-code">{brief.recipientId}</code>
              </div>
            </div>

            <section className="cp-console" aria-label="License window records">
              {!orders.length ? (
                <div className="cp-empty-panel">
                  <p>No purchases in this view.</p>
                </div>
              ) : (
                <>
                  {rightsPage.items.map(({ o, rights, from, until }) => (
                    <article className="cp-row cp-rights-row" key={o.txHash}>
                      <div className="cp-row-title-line">
                        <StatusBadge tone={rightsTone(rights)}>{rights}</StatusBadge>
                        <code className="cp-mono cp-muted">{o.txHash.slice(0, 12)}</code>
                      </div>
                      <p className="cp-meta-icon cp-window-range">
                        <IconClock size={13} />
                        <span>
                          {date(from * 1000)} – {date(until * 1000)}
                        </span>
                      </p>
                      <div className="cp-row-end">
                        <a className={secondary} href={'#studio?orders=' + o.txHash}>
                          Inspect order
                        </a>
                      </div>
                    </article>
                  ))}
                  <div className="cp-pagination-wrap">
                    <Pagination
                      page={rightsPage.page}
                      pageSize={rightsPage.pageSize}
                      totalItems={rightsPage.totalItems}
                      onPageChange={rightsPage.setPage}
                      pageSizeOptions={[10, 25, 50]}
                      onPageSizeChange={rightsPage.setPageSize}
                      label="License windows pagination"
                      itemLabel={['order', 'orders']}
                    />
                  </div>
                </>
              )}
            </section>
          </div>
        )}

        {view === 'Activity' && (
          <div className="cp-stack">
            <div className="cp-section-head">
              <h2>Delivery history</h2>
              <p className="cp-muted">
                Saved versions, checkouts and local download requests. Refresh reviews for decisions. Downloads do not
                confirm receipt.
              </p>
            </div>

            <section className="cp-console" aria-label="Delivery activity log">
              {!events.length ? (
                <div className="cp-empty-panel">
                  <p>No recorded activity yet.</p>
                </div>
              ) : (
                <>
                  <div className="cp-event-list">
                    {eventsPage.items.map((e, i) => (
                      <div className="cp-event" key={eventsPage.startIndex + i}>
                        <span className="cp-event-dot" aria-hidden="true" />
                        <time>{date(e.at)}</time>
                        <span className="cp-event-text">{e.text}</span>
                      </div>
                    ))}
                  </div>
                  <div className="cp-pagination-wrap">
                    <Pagination
                      page={eventsPage.page}
                      pageSize={eventsPage.pageSize}
                      totalItems={eventsPage.totalItems}
                      onPageChange={eventsPage.setPage}
                      pageSizeOptions={[20, 50, 100]}
                      onPageSizeChange={eventsPage.setPageSize}
                      label="Delivery history pagination"
                      itemLabel={['event', 'events']}
                    />
                  </div>
                </>
              )}
            </section>
          </div>
        )}
      </div>

      {!!orders.length && (
        <p className="cp-footnote">
          <IconInfo size={14} />
          <span>
            Evidence reports include Testnet purchases, proofs, activity and loaded decision receipts. Keep private.
            Download WAV and .stpf files separately from each order.
          </span>
        </p>
      )}
    </>
  )
}
