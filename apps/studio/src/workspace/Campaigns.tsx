import { safeParseXlm, campaignHealth, campaignReport } from './campaignReport'
import { formats } from '../catalog/editions'
import { useEffect, useState, type FormEvent } from 'react'
import { liveQuery } from 'dexie'
import {
  IconArrowLeft,
  IconChevronRight,
  IconClock,
  IconDownload,
  IconEdit,
  IconFile,
  IconInfo,
  IconLayers,
  IconPlus,
  IconRefresh,
  IconUpload,
  IconWallet,
  PageSkeleton,
  Pagination,
  SleevePrint,
  SoundField,
  StatusBadge,
  StudioHeading,
  ViewTabs,
  formatAudioTime,
  reviewStatus,
  usePagination,
  type BadgeTone,
  type ProducerReview,
} from '@stemproof/ui'
import { useWallet } from '../wallet/WalletContext'
import { download, enc, listProducerReviews } from '../catalog/api'
import { history } from '../catalog/mixRecovery'
import { newBriefIds, readBriefFile, validateBrief, type Brief } from '../catalog/brief'
import { duration } from '../audio/arrange'
import { assetSymbolFor } from '../catalog/rules'
import { formatAssetAmount, formatAssetWithSymbol, formatXlm, parseXlm } from '../orders/money'
import { clearManualReview, loadManualReview, type ManualReviewHandoff } from '../supervisor/manualReview'
import { fresh, list, projectWriter } from '../timeline/projects'
import { Overview } from '../timeline/Overview'
import { campaigns, type Plan } from './campaignStore'
import { CampaignSmartAccountDialog } from './CampaignSmartAccount'
import { walletAccounts } from './budgetSync'
import { delivery, groupCampaigns, keyOf, payments, type Campaign } from './campaign'
import './campaigns.css'

const secondary = 'fc-btn fc-btn-secondary fc-btn-sm'
const primary = 'fc-btn fc-btn-primary fc-btn-sm'
const views = ['Overview', 'Music', 'Deliverables', 'Reviews', 'Rights', 'Activity'].map((id) => ({ id, label: id }))
const date = (ms: number) =>
  !Number.isFinite(new Date(ms).getTime())
    ? 'Unknown date'
    : new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
const href = (id: string) => '#campaigns?id=' + id
const json = (name: string, data: unknown) => download(name, new Blob([enc(data)], { type: 'application/json' }))

function reviewTone(label: string): BadgeTone {
  const s = label.toLowerCase()
  if (s.includes('approved')) return 'pass'
  if (s.includes('change') || s.includes('needs') || s.includes('review')) return 'warn'
  if (s.includes('reject') || s.includes('declin')) return 'fail'
  return 'neutral'
}

function rightsTone(label: string): BadgeTone {
  const s = label.toLowerCase()
  if (s.includes('active') || s.includes('valid')) return 'pass'
  if (s.includes('expired') || s.includes('check brief') || s.includes('failed')) return 'fail'
  if (s.includes('pending') || s.includes('not yet') || s.includes('upcoming')) return 'warn'
  return 'neutral'
}

function orderStateTone(state: string): BadgeTone {
  if (state === 'settled') return 'pass'
  if (state === 'failed') return 'fail'
  return 'warn'
}

function deliveryStatusTone(status: string): BadgeTone {
  if (status === 'Ready') return 'pass'
  if (status === 'Blocked') return 'fail'
  if (status === 'Needs evidence' || status === 'Review') return 'warn'
  return 'neutral'
}

async function load(scope: string, account?: string) {
  const orders = account ? await history(account) : []
  const plans = await campaigns.plans.where('scope').equals(scope).toArray()
  const downloads = await campaigns.downloads
    .where('txHash')
    .anyOf(orders.map((o) => o.txHash))
    .toArray()
  const guestPlans = scope === 'guest' ? [] : await campaigns.plans.where('scope').equals('guest').toArray()
  const groups = groupCampaigns(plans, await list(true), orders)
  if (account) {
    const accounts = await walletAccounts(account)
    for (const group of groups) {
      group.accounts = accounts.filter(a => a.campaignId === group.id)
        .map(({ contractId, spent, budgetCap, budgetCheckedAt, assetSymbol }) =>
          ({ contractId, spent, budgetCap, assetSymbol, ...(budgetCheckedAt && { budgetCheckedAt }) }))
    }
  }
  return { guestPlans, groups, downloads }
}
const hasPurchases = (c: Campaign) => c.orders.length > 0 || !!c.accounts?.some(a => BigInt(a.spent) > 0n)
type Data = Awaited<ReturnType<typeof load>>

function PlanForm({ scope, current, done }: { scope: string; current?: Campaign; done: () => void }) {
  const [error, fail] = useState('')
  const [busy, saving] = useState(false)
  const [imported, setBrief] = useState<Brief>()
  const brief = current?.brief ?? imported
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const field = (key: string) => String(data.get(key) ?? '').trim()
    saving(true)
    try {
      const budget = field('budget')
      if (budget) parseXlm(budget)
      const value = validateBrief({
        ...(brief ?? {
          ...newBriefIds(),
          schema: 'stemproof/brief/1',
          useCode: 1,
          label: field('client') + ' / ' + field('campaign'),
        }),
        useAt: brief?.useAt || String(Date.parse(field('use') + 'Z') / 1000),
      })
      if (!brief && (!field('client') || !field('campaign'))) throw Error('Enter both names.')
      const id = keyOf(value)
      const plan: Plan = { scope, id, brief: value, budget, requirements: field('requirements'), updated: Date.now() }
      await campaigns.transaction('rw', campaigns.plans, async () => {
        const existing = await campaigns.plans.get([scope, id])
        if (existing?.updated !== current?.plan?.updated)
          throw Error('A saved plan already exists. Reopen the campaign to see it.')
        await campaigns.plans.put(plan)
      })
      done()
      location.hash = href(id)
    } catch (err) {
      fail(err instanceof Error ? err.message : 'Could not save this plan.')
    } finally {
      saving(false)
    }
  }
  return (
    <form className="cp-card cp-form" onSubmit={save}>
      <div className="cp-card-head">
        <div>
          <h2>{current ? 'Edit plan' : 'New campaign'}</h2>
          <p className="cp-muted">
            {current
              ? 'Update private budget and client requirements for this brief.'
              : 'Create a campaign brief or import a StemProof brief.json file.'}
          </p>
        </div>
      </div>

      {!current && (
        <label className="cp-file-drop">
          <span className="cp-file-drop-icon" aria-hidden="true">
            <IconUpload size={16} />
          </span>
          <span className="cp-file-drop-copy">
            <strong>Import a client brief</strong>
            <span>Choose a .json file to lock campaign and recipient IDs</span>
          </span>
          <input
            type="file"
            accept=".json"
            aria-label="Import a client brief"
            disabled={busy}
            onChange={async (e) => {
              const file = e.target.files?.[0]
              if (!file) return
              e.target.value = ''
              saving(true)
              fail('')
              setBrief(undefined)
              try {
                setBrief(await readBriefFile(file))
              } catch {
                fail('Choose a valid StemProof brief.json.')
              } finally {
                saving(false)
              }
            }}
          />
        </label>
      )}

      {imported && (
        <div className="cp-brief-chip">
          <span className="cp-brief-chip-info">
            <IconFile size={15} />
            <strong>{imported.label}</strong>
            <span className="cp-mono">{date(+imported.useAt * 1000)}</span>
          </span>
          <button type="button" className={secondary} onClick={() => setBrief(undefined)}>
            Remove brief
          </button>
        </div>
      )}

      {!brief && (
        <div className="cp-pair">
          <label className="cp-field">
            <span>Client</span>
            <input className="sp-input" required name="client" placeholder="e.g. Northstar" />
          </label>
          <label className="cp-field">
            <span>Campaign name</span>
            <input className="sp-input" required name="campaign" placeholder="e.g. Summer Launch 2027" />
          </label>
        </div>
      )}

      <div className="cp-pair">
        {!brief?.useAt && (
          <label className="cp-field">
            <span>Intended use (UTC)</span>
            <input className="sp-input" type="datetime-local" required name="use" />
          </label>
        )}
        <label className="cp-field">
          <span>Music budget (XLM)</span>
          <input
            className="sp-input cp-mono-input"
            name="budget"
            inputMode="decimal"
            placeholder="0.00"
            defaultValue={current?.plan?.budget}
          />
        </label>
      </div>

      <label className="cp-field">
        <span>Client requirements</span>
        <textarea
          className="sp-textarea"
          rows={3}
          name="requirements"
          placeholder="Cut lengths, stem delivery expectations, or approval notes"
          defaultValue={current?.plan?.requirements}
        />
      </label>

      {error && (
        <p className="sp-alert sp-alert-fail" role="alert">
          {error}
        </p>
      )}

      <div className="cp-form-foot">
        <p className="cp-form-note">
          <IconInfo size={14} />
          <span>
            Plans stay in this browser’s {scope === 'guest' ? 'guest' : 'account'} workspace. Requirements and budget
            are private and separate from the license.
          </span>
        </p>
        <div className="cp-tools">
          <button type="button" className={secondary} disabled={busy} onClick={done}>
            Cancel
          </button>
          <button className={primary} disabled={busy}>
            Save campaign
          </button>
        </div>
      </div>
    </form>
  )
}

function CampaignArt({ campaign: c }: { campaign: Campaign }) {
  const slipIds =
    c.orders.length > 0
      ? c.orders.slice(0, 2).map((o) => o.editionDigest ?? o.digest ?? o.txHash)
      : c.mixes
          .filter((m) => !m.parent)
          .slice(0, 2)
          .map((m) => m.session.sources[0]?.id ?? m.id)

  if (!slipIds.length) {
    return (
      <div className="cp-art cp-art-single" aria-hidden="true">
        <SleevePrint id={c.id} />
      </div>
    )
  }

  return (
    <div className="cp-art cp-art-folio" data-count={slipIds.length} aria-hidden="true">
      {slipIds.map((id, idx) => (
        <div className="cp-art-slip" key={id + '-' + idx}>
          <SleevePrint id={id} />
        </div>
      ))}
      <div className="cp-art-cover">
        <SleevePrint id={c.id} />
      </div>
    </div>
  )
}

function CampaignReviewComments({
  review: r,
  comments,
}: {
  review: ProducerReview
  comments: ProducerReview['comments']
}) {
  const paged = usePagination(comments, { defaultPageSize: 8, resetKey: r.id })
  if (!comments.length) return null
  return (
    <div className="cp-comments">
      {paged.items.map((k) => (
        <div className="cp-comment" key={k.id}>
          <div className="cp-comment-head">
            <strong>{r.versions.find((v) => v.id === k.versionId)?.label}</strong>
            <span className="cp-id-pill">{formatAudioTime(k.timestampMs / 1000)}</span>
            <span className="cp-muted">{k.authorName}</span>
          </div>
          <p>{k.body}</p>
        </div>
      ))}
      <Pagination
        compact
        page={paged.page}
        pageSize={paged.pageSize}
        totalItems={paged.totalItems}
        onPageChange={paged.setPage}
        label="Open review comments pagination"
        itemLabel={['comment', 'comments']}
      />
    </div>
  )
}

function PayoutSplit({ payees }: { payees: Map<string, bigint> }) {
  const entries = Array.from(payees.entries()).filter(([, amount]) => amount > 0n)
  if (entries.length < 2) return null
  return (
    <div className="cp-split" aria-hidden="true">
      {entries.map(([addr, amount], i) => (
        <span key={addr} data-slot={i % 3} style={{ flexGrow: Number(amount) }} />
      ))}
    </div>
  )
}

const HANDOFF_REASON_LABELS: Record<ManualReviewHandoff['reason'], string> = {
  private_offer: 'Private negotiated offer',
  rights_escalation: 'Rights escalation requested',
  rights_mask_mismatch: 'Required rights mask mismatch',
  over_per_order_cap: 'Exceeds per-order spend limit',
  over_cumulative_cap: 'Exceeds remaining campaign cap',
  delegate_expired: 'Delegate grant expired',
  delegate_revoked: 'Delegate grant revoked',
  delegate_paused: 'Delegate paused by operator',
  account_inactive: 'Campaign smart account inactive',
}

const HANDOFF_RIGHT_BITS = [
  [1, 'Distribute'],
  [2, 'Source handoff'],
  [4, 'Trim'],
  [8, 'Offset'],
  [16, 'Gain'],
  [32, 'Mute'],
  [64, 'Recut'],
] as const

function formatHandoffRights(mask: number): string {
  if (mask === 0) return 'Any granted flags'
  const active = HANDOFF_RIGHT_BITS.filter(([bit]) => (mask & bit) !== 0).map(([, label]) => label)
  return active.length > 0 ? active.join(', ') : `Mask ${mask}`
}

function ManualReviewCard({
  handoff,
  hasWallet,
  onConnect,
  onDismiss,
}: {
  handoff: ManualReviewHandoff
  hasWallet: boolean
  onConnect: () => void
  onDismiss: () => void
}) {
  return (
    <section className="cp-card" aria-label="Manual review required">
      <div className="cp-card-head">
        <div>
          <h2>Manual review required</h2>
          <p className="cp-muted">
            {HANDOFF_REASON_LABELS[handoff.reason]} · {handoff.message}
          </p>
        </div>
        <StatusBadge tone="warn">Zero spend executed</StatusBadge>
      </div>
      <div className="cp-id-strip">
        {handoff.stemId && (
          <div className="cp-id-cell">
            <span className="cp-id-label">Recording</span>
            <strong>{handoff.stemId}</strong>
          </div>
        )}
        {handoff.amountUnits && (
          <div className="cp-id-cell">
            <span className="cp-id-label">Requested price</span>
            <strong className="cp-mono">
              {formatAssetAmount(handoff.amountUnits, handoff.assetSymbol)} {handoff.assetSymbol}
            </strong>
          </div>
        )}
        {handoff.requiredRightsMask !== undefined && (
          <div className="cp-id-cell">
            <span className="cp-id-label">Required rights</span>
            <span>{formatHandoffRights(handoff.requiredRightsMask)}</span>
          </div>
        )}
        {handoff.payee && (
          <div className="cp-id-cell">
            <span className="cp-id-label">Payee</span>
            <code className="cp-wallet-code">{handoff.payee}</code>
          </div>
        )}
        {handoff.privateOffer && (
          <div className="cp-id-cell">
            <span className="cp-id-label">Offer type</span>
            <span>Private negotiated offer</span>
          </div>
        )}
        {handoff.campaignId && (
          <div className="cp-id-cell">
            <span className="cp-id-label">Campaign</span>
            <code className="cp-wallet-code">{handoff.campaignId}</code>
          </div>
        )}
        {handoff.smartAccount && (
          <div className="cp-id-cell">
            <span className="cp-id-label">Smart account</span>
            <code className="cp-wallet-code">{handoff.smartAccount}</code>
          </div>
        )}
        {handoff.procurementId && (
          <div className="cp-id-cell">
            <span className="cp-id-label">Procurement</span>
            <code className="cp-wallet-code">{handoff.procurementId}</code>
          </div>
        )}
      </div>
      <div className="cp-tools" style={{ marginTop: 12 }}>
        {!hasWallet && location.protocol !== 'file:' && (
          <button type="button" className={primary} onClick={onConnect}>
            <IconWallet size={14} />
            Connect paying wallet
          </button>
        )}
        <a className={hasWallet ? primary : secondary} href="#studio">
          Open Studio to sign manually
        </a>
        <button type="button" className={secondary} onClick={onDismiss}>
          Dismiss
        </button>
      </div>
    </section>
  )
}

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
  const [data, set] = useState<Data>()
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
    const sub = liveQuery(() => load(scope, wallet?.account)).subscribe({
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
        <Workspace key={current.id} scope={scope} campaign={current} downloads={data.downloads} />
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

function Workspace({
  scope,
  campaign: c,
  downloads,
}: {
  scope: string
  campaign: Campaign
  downloads: Data['downloads']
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
