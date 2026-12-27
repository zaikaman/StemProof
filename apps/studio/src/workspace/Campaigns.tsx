import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import {
  IconChevronRight,
  IconClock,
  IconInfo,
  IconLayers,
  IconPlus,
  IconRefresh,
  IconWallet,
  PageSkeleton,
  Pagination,
  SoundField,
  StatusBadge,
  StudioHeading,
  usePagination,
} from '@stemproof/ui'
import { formatAssetWithSymbol, formatXlm } from '../orders/money'
import { clearManualReview, loadManualReview, type ManualReviewHandoff } from '../supervisor/manualReview'
import { useWallet } from '../wallet/WalletContext'
import { PlanForm } from './CampaignPlanForm'
import { CampaignArt, ManualReviewCard, PayoutSplit } from './CampaignPrimitives'
import { CampaignWorkspace } from './CampaignWorkspace'
import { payments } from './campaign'
import { campaignHealth } from './campaignReport'
import { campaigns } from './campaignStore'
import {
  date,
  hasPurchases,
  href,
  loadCampaignData,
  primary,
  secondary,
  type CampaignData,
} from './campaignViewHelpers'
import './campaigns.css'

export default function Campaigns({
  scope,
  selected,
  procurement,
}: {
  scope: string
  selected: string | null
  procurement?: string | null
}) {
  const { wallet, setPickerOpen } = useWallet()
  const [data, set] = useState<CampaignData>()
  const [error, fail] = useState(false)
  const [creating, create] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<'all' | 'orders' | 'drafts'>('all')
  const [revision, refresh] = useState(0)
  const [nowSec] = useState(() => Math.floor(Date.now() / 1000))
  const [manualReview, setManualReview] = useState<ManualReviewHandoff | null>(() => loadManualReview(procurement))
  useEffect(() => {
    setManualReview(loadManualReview(procurement))
  }, [procurement, selected])
  const dismissManualReview = () => {
    clearManualReview()
    setManualReview(null)
  }
  useEffect(() => {
    const update = () => refresh((n) => n + 1)
    window.addEventListener('stemproof-mix-saved', update)
    window.addEventListener('focus', update)
    const sub = liveQuery(() => loadCampaignData(scope, wallet?.account)).subscribe({
      next: (d) => {
        set(d)
        fail(false)
      },
      error: () => fail(true),
    })
    return () => {
      sub.unsubscribe()
      window.removeEventListener('stemproof-mix-saved', update)
      window.removeEventListener('focus', update)
    }
  }, [scope, wallet?.account, revision])

  const current = data?.groups.find((g) => g.id === selected)
  const term = query.trim().toLowerCase()
  const withOrdersCount = data?.groups.filter(hasPurchases).length ?? 0
  const draftsCount = (data?.groups.length ?? 0) - withOrdersCount
  const showFilter = !!wallet && withOrdersCount > 0 && draftsCount > 0
  const activeFilter = showFilter ? filter : 'all'
  const matches = (data?.groups ?? []).filter((c) => {
    if (activeFilter === 'orders' && !hasPurchases(c)) return false
    if (activeFilter === 'drafts' && hasPurchases(c)) return false
    if (!term) return true
    return [c.brief.label, c.id, c.brief.recipientId, c.plan?.requirements ?? '']
      .join(' ')
      .toLowerCase()
      .includes(term)
  })
  const campaignsPage = usePagination(matches, {
    defaultPageSize: 10,
    resetKey: `${scope}|${activeFilter}|${term}`,
  })

  if (error) {
    return (
      <section className="cp-section">
        <div className="cp-alert-row" role="alert">
          <p className="sp-alert sp-alert-fail">Campaign data unavailable.</p>
          <button className={secondary} onClick={() => refresh((n) => n + 1)}>
            <IconRefresh size={14} />
            Retry
          </button>
        </div>
      </section>
    )
  }

  if (!data) {
    return <PageSkeleton variant="projects" label="Opening campaigns…" />
  }

  const guest = !current?.plan && data.guestPlans.find((p) => p.id === selected)
  const copy = guest && (
    <div className="cp-callout">
      <div className="cp-callout-copy">
        <IconInfo size={16} />
        <p>
          A guest plan exists for this brief on this device. Copy its budget and requirements to this local workspace?
        </p>
      </div>
      <button
        className={secondary}
        onClick={() => void campaigns.plans.add({ ...guest, scope, updated: Date.now() }).catch(() => fail(true))}
      >
        Copy guest plan
      </button>
    </div>
  )

  if (current) {
    return (
      <>
        {copy && <div className="cp-feedback">{copy}</div>}
        {manualReview && (!manualReview.campaignId || manualReview.campaignId === current.id) && (
          <div className="cp-feedback">
            <ManualReviewCard
              handoff={manualReview}
              hasWallet={!!wallet}
              onConnect={() => setPickerOpen(true)}
              onDismiss={dismissManualReview}
            />
          </div>
        )}
        <CampaignWorkspace key={current.id} scope={scope} campaign={current} downloads={data.downloads} />
      </>
    )
  }

  const totals = wallet ? matches.map(c => payments(c.orders, c.accounts)) : []
  const matchedUsdc = totals.reduce((sum, t) => sum + t.usdc.spent, 0n)
  const matchedSpend = totals.reduce((sum, t) => sum + t.spent, 0n)

  return (
    <>
      <StudioHeading
        title="Campaigns"
        actions={
          <div className="cp-tools">
            {wallet ? (
              <a className={secondary} href="#library">
                Purchased library
              </a>
            ) : (
              location.protocol !== 'file:' && (
                <button className={secondary} onClick={() => setPickerOpen(true)}>
                  <IconWallet size={14} />
                  Connect paying wallet
                </button>
              )
            )}
            {!creating && (
              <button className={primary} onClick={() => create(true)}>
                <IconPlus size={14} />
                New campaign
              </button>
            )}
          </div>
        }
      >
        <p>Group mixes by client brief and track licensing against your budget.</p>
      </StudioHeading>

      {manualReview && (
        <div className="cp-feedback">
          <ManualReviewCard
            handoff={manualReview}
            hasWallet={!!wallet}
            onConnect={() => setPickerOpen(true)}
            onDismiss={dismissManualReview}
          />
        </div>
      )}

      {data.groups.length > 0 && !creating && (
        <div className="fc-band cp-bar">
          <div className="cp-search-group">
            <div className="cp-search-wrap">
              <svg
                className="cp-search-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.7}
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input
                type="search"
                className="sp-input"
                aria-label="Search campaigns"
                placeholder="Search campaigns, clients or requirements"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {term && (
              <button type="button" className={secondary} onClick={() => setQuery('')}>
                Clear search
              </button>
            )}
            <span className="cp-count" role="status">
              {matches.length} {matches.length === 1 ? 'campaign' : 'campaigns'}
              {matchedUsdc > 0n && ' · ' + formatAssetWithSymbol(matchedUsdc, 'USDC') + ' settled'}
              {wallet && matchedSpend > 0n ? ` · ${formatXlm(matchedSpend)} XLM settled` : ''}
            </span>
          </div>
          {showFilter && (
            <div className="fc-segmented" role="group" aria-label="Filter campaigns">
              {(
                [
                  ['all', `All (${data.groups.length})`],
                  ['orders', `Purchased (${withOrdersCount})`],
                  ['drafts', `Drafts (${draftsCount})`],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={activeFilter === value}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {(copy || (selected && !guest)) && (
        <div className="cp-feedback">
          {copy}
          {selected && !guest && (
            <p className="cp-notice" role="status">
              <IconInfo size={14} />
              <span>This campaign isn’t available in the current workspace.</span>
            </p>
          )}
        </div>
      )}

      {creating && (
        <div className="cp-section">
          <PlanForm scope={scope} done={() => create(false)} />
        </div>
      )}

      {!data.groups.length && !creating && (
        <section className="sp-card studio-start">
          <SoundField scene="review" />
          <div className="sg-form">
            <h2>Start with the client brief</h2>
            <p>Create a campaign or import brief.json. Each new mix will use the same campaign and recipient IDs.</p>
            <div className="sg-row">
              <a className="fc-btn fc-btn-secondary" href="#studio">
                <IconLayers size={15} />
                Open Studio
              </a>
              <a className="fc-btn fc-btn-secondary" href="#marketplace">
                Browse marketplace
              </a>
            </div>
          </div>
        </section>
      )}

      {data.groups.length > 0 && !creating && (
        <>
          <section className="cp-console cp-directory" aria-label="Campaigns directory">
            {!matches.length ? (
              <div className="cp-empty-panel">
                <p role="status">No matching campaigns.</p>
                <div className="cp-tools">
                  {term && (
                    <button type="button" className={secondary} onClick={() => setQuery('')}>
                      Clear search
                    </button>
                  )}
                  {activeFilter !== 'all' && (
                    <button type="button" className={secondary} onClick={() => setFilter('all')}>
                      Show all campaigns
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <>
                {campaignsPage.items.map((c) => {
                  const h = campaignHealth(c, !!wallet, nowSec)
                  const subText = c.plan?.requirements
                    ? c.plan.requirements
                    : h.passkeySpent > 0n ? `${formatXlm(h.passkeySpent)} XLM via passkey · Stellar Testnet`
                    : c.orders.length > 0
                      ? `${h.wallets.size === 1 ? '1 paid wallet' : `${h.wallets.size} paid wallets`} · Stellar Testnet`
                      : h.mixCount > 0
                        ? 'No private requirements saved yet'
                        : 'Add requirements, budget or a mix'
                  const meterPct =
                    wallet && h.budget !== undefined && h.budget > 0n
                      ? Math.min(100, Math.round((Number(h.spent) / Number(h.budget)) * 100))
                      : 0
                  return (
                    <a
                      className="cp-row cp-link cp-campaign-row"
                      data-status={h.rail}
                      href={href(c.id)}
                      key={c.id}
                    >
                      <CampaignArt campaign={c} />
                      <div className="cp-row-id">
                        <div className="cp-row-title-line">
                          <strong className="cp-row-title">{c.brief.label}</strong>
                          <StatusBadge tone={h.badge.tone}>{h.badge.label}</StatusBadge>
                          {wallet && h.budget !== undefined && !h.overBudget && (
                            <StatusBadge tone="pass">Within budget</StatusBadge>
                          )}
                        </div>
                        <p className={c.plan?.requirements ? 'cp-row-sub' : 'cp-row-sub cp-row-sub-muted'}>
                          {subText}
                        </p>
                        {wallet && <PayoutSplit payees={h.payees} />}
                        <div className="cp-row-meta">
                          <span className="cp-id-pill">Campaign {c.id.slice(0, 8)}</span>
                          <span className="cp-id-pill">Recipient {c.brief.recipientId.slice(0, 8)}</span>
                          {c.brief.useAt && (
                            <span className="cp-meta-icon">
                              <IconClock size={12} />
                              {date(+c.brief.useAt * 1000)}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="cp-row-panel">
                        <div className="cp-panel-top">
                          {wallet ? (
                            <strong className="cp-panel-amount">
                              {h.usdc.spent > 0n && <span>{formatAssetWithSymbol(h.usdc.spent, 'USDC')} · </span>}
                              {formatXlm(h.spent)}
                              <span>{h.budget !== undefined ? ` / ${formatXlm(h.budget)} XLM` : ' XLM'}</span>
                            </strong>
                          ) : (
                            <strong className="cp-panel-amount cp-panel-offline">
                              {h.budget !== undefined ? `${formatXlm(h.budget)} XLM` : 'Wallet offline'}
                            </strong>
                          )}
                          <span className={h.overBudget ? 'cp-panel-note cp-over' : 'cp-panel-note'}>
                            {wallet
                              ? h.budget !== undefined
                                ? h.overBudget
                                  ? `${formatXlm(h.spent - h.budget)} over`
                                  : `${formatXlm(h.budget - h.spent)} left`
                                : h.spent > 0n
                                  ? 'Budget unset'
                                  : 'No spend'
                              : h.budget !== undefined
                                ? 'Budget'
                                : 'Offline'}
                          </span>
                        </div>
                        {wallet && h.budget !== undefined && (
                          <div className="cp-panel-meter" data-over={String(h.overBudget)} aria-hidden="true">
                            <span style={{ width: `${meterPct}%` }} />
                          </div>
                        )}
                        <div className="cp-panel-foot">
                          <span>
                            {h.mixCount === 1 ? '1 mix' : `${h.mixCount} mixes`} ·{' '}
                            {h.passkeySpent > 0n ? 'Passkey payments' : c.orders.length === 1 ? '1 order' : `${c.orders.length} orders`}
                          </span>
                          {wallet && h.wallets.size > 0 && (
                            <span>{h.wallets.size === 1 ? '1 wallet' : `${h.wallets.size} wallets`}</span>
                          )}
                        </div>
                      </div>
                      <div className="cp-row-end">
                        <IconChevronRight size={16} className="cp-row-arrow" />
                      </div>
                    </a>
                  )
                })}
                <div className="cp-pagination-wrap">
                  <Pagination
                    page={campaignsPage.page}
                    pageSize={campaignsPage.pageSize}
                    totalItems={campaignsPage.totalItems}
                    onPageChange={campaignsPage.setPage}
                    pageSizeOptions={[10, 20, 50]}
                    onPageSizeChange={campaignsPage.setPageSize}
                    label="Campaigns pagination"
                    itemLabel={['campaign', 'campaigns']}
                  />
                </div>
              </>
            )}
          </section>
          <p className="cp-footnote">
            <IconInfo size={14} />
            <span>
              Campaign plans stay in this browser’s {scope === 'guest' ? 'guest' : 'account'} workspace. Settled
              spend includes Studio orders and passkey accounts. Only XLM counts toward the XLM budget.
            </span>
          </p>
        </>
      )}
    </>
  )
}
