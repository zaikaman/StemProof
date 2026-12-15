import { Reviewer } from './trust/Reviewer'
import { Progress } from './Progress'
import { Sharing } from './Sharing'
import { Library, type Entry } from './Library'
import { RecutPanel } from './recut/RecutPanel'
import { Settings } from './Settings'
import { lazy, Suspense } from 'react'
import { downloadBytes as downloadReview } from './trust/PolicyEnroll'
import { navigation, reviewKit } from '@stemproof/ui'
const Team = lazy(() => import('./Team'))
import { useEffect, useState } from 'react'
import { liveQuery } from 'dexie'
import {
  AppShell,
  Fingerprint,
  IconFolder,
  IconKey,
  IconLayers,
  IconShieldCheck,
  StatusBadge,
  type NavGroup,
} from '@stemproof/ui'
import { homeHref } from '@stemproof/ui/site'
import { type SignedOrder } from '@stemproof/stellar'
import { validateOrder } from '@stemproof/generated/stemproof.js'
import { Contributor } from './Contributor'
import { PayoutConnection } from './offers/PayoutConnection'
import { PurchasedStudio } from './timeline/Studio'
import { ProjectForm } from './orders/ProjectForm'
import { db, type OrderRecord } from './orders/db'
import { saveOrder } from './orders/journal'
import { OrderHistory } from './orders/OrderHistory'
import { CheckoutReview } from './orders/CheckoutReview'
import { ReceiptPanel } from './receipts/ReceiptPanel'
import { ReceiptClient } from './receipts/client'
import { resumeCollection } from './receipts/collect'
import { TrustSetup } from './trust/TrustSetup'
import { Provenance, stillCurrent } from '@stemproof/ui'
import type { TrustBundle } from './trust/PolicyEnroll'
import { DemoStart } from './demo/DemoStart'
import { LiveOrder, PilotSetup } from './demo/LiveOrder'
import { orders } from './demo/Fixtures'
import { formatXlm, totalStroops } from './orders/money'

const collector = new ReceiptClient(import.meta.env.VITE_RECEIPT_ORIGIN || 'http://127.0.0.1:8787')

function Workspace({ trust, entry }: { trust: TrustBundle; entry: Entry | undefined }) {
  const { policy, bytes, validators } = trust
  const [view, setView] = useState<'history' | 'project' | 'review' | 'mix'>(
    entry && !entry.status ? 'project' : 'history',
  )
  const [selected, setSelected] = useState(entry)
  const [mixKey, setMixKey] = useState('')
  const [key, setKey] = useState('')
  const [order, setOrder] = useState<OrderRecord>()
  const [error, setError] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    void resumeCollection(bytes, validators, collector, controller.signal).catch(() =>
      setError('Evidence polling stopped. Reopen the workspace to retry.'),
    )
    return () => controller.abort()
  }, [bytes, validators])

  useEffect(() => {
    if (!key) return
    const sub = liveQuery(() => db.orders.get(key)).subscribe({
      next: setOrder,
      error: () => setError('Order unavailable. Check local storage.'),
    })
    return () => sub.unsubscribe()
  }, [key])

  function select(id: string) {
    setKey(id)
    setView('review')
    setError('')
    window.scrollTo(0, 0)
  }

  useEffect(() => {
    if (!entry?.status) return
    void db.orders
      .where('profile')
      .equals(policy.epoch)
      .filter(
        (o) =>
          o.purchase.checkout === policy.checkout &&
          o.purchase.orderId === entry.data.project.orderId &&
          o.purchase.payer === entry.data.project.payer,
      )
      .first()
      .then((o) => (o ? select(o.key) : setError('Reopen this order under the original workspace.')))
  }, [entry, policy])
  async function save(value: SignedOrder) {
    const digest = validateOrder(new TextEncoder().encode(JSON.stringify(value)), bytes)
    const saved = await saveOrder(value, digest)
    select(saved.key)
  }

  return (
    <>
      {trust.managed && (
        <div className="fc-band fc-band-tight">
          <Provenance managed={trust.managed} />
        </div>
      )}
      <div className="fc-band fc-band-tight workspace-bar">
        <div className="fc-segmented" role="group" aria-label="Workspace view">
          <button
            type="button"
            aria-pressed={view === 'history'}
            onClick={() => {
              setSelected(undefined)
              setView('history')
            }}
          >
            Orders
          </button>
          <button
            type="button"
            aria-pressed={view === 'project'}
            onClick={() => {
              if (view !== 'project') setSelected(undefined)
              setView('project')
            }}
          >
            {selected && view === 'project' ? 'Current project' : 'New project'}
          </button>
          {order && order.key === key && order.profile === policy.epoch && (
            <button type="button" aria-pressed={view === 'review'} onClick={() => setView('review')}>
              Active checkout
            </button>
          )}
          {mixKey && mixKey === key && (
            <button type="button" aria-pressed={view === 'mix'} onClick={() => setView('mix')}>
              Mix
            </button>
          )}
        </div>

        <details className="workspace-policy-meta">
          <summary>Review details</summary>
          <StatusBadge tone="info">{policy.epoch}</StatusBadge>
          <span className="sp-mono text-xs text-[var(--alpha-56)]">
            Ledgers {policy.firstLedger}–{policy.lastLedger} · {policy.signers.length} signers
          </span>
          {!trust.managed && (
            <>
              <button
                type="button"
                className="fc-btn fc-btn-secondary fc-btn-sm"
                onClick={() =>
                  downloadReview('team.spteam', 'application/octet-stream', reviewKit(bytes, validators))
                }
              >
                Download review kit
              </button>
              <p className="sp-field-hint">
                Share only as an independent reviewer. Confirm the source of both files separately.
              </p>
            </>
          )}
        </details>
      </div>

      {error && (
        <div className="fc-band fc-band-tight">
          <p role="alert" className="sp-alert sp-alert-fail">
            {error}
          </p>
        </div>
      )}

      {(view === 'review' || view === 'mix') && (
        <div className="fc-band fc-band-tight">
          <Progress step={view === 'mix' ? 5 : 4} />
        </div>
      )}
      {view === 'history' && <OrderHistory policy={policy} client={collector} onSelect={select} />}

      {view === 'project' && (
        <ProjectForm key={policy.policyId} policy={policy} entry={selected} onOrder={save} />
      )}

      {view === 'mix' && order?.key === key && order.profile === policy.epoch && (
        <PurchasedStudio key={key} order={order} trust={trust} />
      )}
      {view === 'review' && order && order.key === key && order.profile === policy.epoch && (
        <>
          <CheckoutReview key={key} order={order} policy={policy} client={collector} />
          {order.txHash && (
            <ReceiptPanel
              key={key + order.txHash}
              order={order}
              policy={bytes}
              validators={validators}
              client={collector}
              onContinue={() => {
                setMixKey(key)
                setView('mix')
                window.scrollTo(0, 0)
              }}
            />
          )}
        </>
      )}
    </>
  )
}

function Examples({ start }: { start: () => void }) {
  return (
    <section aria-label="Historical testnet purchases">
      {import.meta.env.STEMPROOF_SITE && (
        <div className="fc-band">
          <a
            className="fc-btn fc-btn-primary"
            href={document.querySelector('meta[name="stemproof-root"]') ? homeHref + '#listen' : '#listen'}
          >
            Try the guided comparison
          </a>
        </div>
      )}
      <DemoStart />

      <div className="fc-band">
        <div className="examples-list">
          {orders.map(({ purchase, transactionHash }, i) => {
            const total = formatXlm(totalStroops(purchase.items.map((x) => x.price)))
            return (
              <details key={transactionHash} className="sp-card sp-disclosure example-card" open={i === 0}>
                <summary className="example-summary">
                  <div className="example-summary-left">
                    <span className="master-art" aria-hidden="true">
                      {i ? 'B' : 'A'}
                    </span>
                    <div className="example-heading">
                      <strong>Campaign {i ? 'B' : 'A'}</strong>
                      <span className="example-sub">Drums / Bass / Keys</span>
                    </div>
                  </div>
                  <strong className="sp-mono example-total">{total} XLM</strong>
                </summary>

                <div className="example-body mt-4">
                  <div className="overflow-x-auto">
                    <table className="sp-table">
                      <thead>
                        <tr>
                          <th>Part</th>
                          <th>Payee</th>
                          <th className="col-num">Amount</th>
                        </tr>
                      </thead>
                      <tbody>
                        {purchase.items.map((item) => (
                          <tr key={item.slot}>
                            <td>
                              <strong>{['Drums', 'Bass', 'Keys'][item.slot]}</strong>
                            </td>
                            <td>
                              <code className="sp-mono text-xs">{item.payee}</code>
                            </td>
                            <td className="sp-mono col-num">{formatXlm(item.price)} XLM</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <dl className="kv-grid mt-3 pt-3 border-t border-[var(--border-faint)]">
                    <dt>Order</dt>
                    <dd>
                      <Fingerprint label="Order ID" value={purchase.orderId} />
                    </dd>
                    <dt>Transaction</dt>
                    <dd>
                      <Fingerprint label="Transaction hash" value={transactionHash} />
                    </dd>
                  </dl>
                </div>
              </details>
            )
          })}
        </div>
      </div>
      <LiveOrder start={start} />
    </section>
  )
}

const modes = [
  'Workspace',
  'Contributor desk',
  'reviewer',
  'invited',
  'Testnet examples',
  'app',
  'projects',
  'new',
  'templates',
  'editor',
  'team',
  'settings',
] as const
type Mode = (typeof modes)[number]

function modeFromHash(): Mode {
  if (typeof window === 'undefined') return 'Workspace'
  const h = window.location.hash
  if (h.startsWith('#join/')) return 'team'
  const page = modes.find((m) => h === '#' + m)
  if (page) return page
  if (h === '#contributor') return 'Contributor desk'
  if (h === '#examples') return 'Testnet examples'
  return 'Workspace'
}

export function App({
  collaboration,
  homeTarget,
  verifyTarget,
}: {
  collaboration?: boolean | undefined
  homeTarget?: string | undefined
  verifyTarget?: string | undefined
} = {}) {
  const [mode, setMode] = useState<Mode>(modeFromHash)
  const [invitation, receive] = useState<File>()
  const [entry, resume] = useState<Entry>()
  const [pilot, setPilot] = useState(false)
  const [trust, setTrust] = useState<TrustBundle>()
  useEffect(() => {
    if (!trust?.managed) return
    const managed = trust.managed
    const expires = managed.packet.payload.expires
    const controller = new AbortController()
    const refresh = async () => {
      const ok = await stillCurrent(managed, controller.signal).catch(() => false)
      if (!ok && !controller.signal.aborted) setTrust(undefined)
    }
    const check = setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    const timer = setInterval(() => {
      if (Date.now() >= expires) setTrust(undefined)
    }, 1000)
    return () => {
      controller.abort()
      clearInterval(timer)
      clearInterval(check)
      window.removeEventListener('focus', refresh)
    }
  }, [trust])

  const resolvedHome = homeTarget ?? (import.meta.env.STEMPROOF_SITE ? homeHref : undefined)
  const resolvedVerify = verifyTarget ?? homeHref + '#verify'

  useEffect(() => {
    const sync = () => {
      // Keep the current desk visible while the home transition closes over it.
      if (homeTarget && (location.hash === homeTarget || !location.hash)) return
      window.scrollTo(0, 0)
      setPilot(false)
      setMode(modeFromHash())
      if (modeFromHash() !== 'Workspace') {
        resume(undefined)
        setTrust((t) => (t?.managed ? undefined : t))
      }
      if (modeFromHash() !== 'Contributor desk') receive(undefined)
    }
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [homeTarget])

  function selectMode(next: Mode) {
    setPilot(false)
    setMode(next)
    const hash =
      next === 'Contributor desk' ? '#contributor' : next === 'Testnet examples' ? '#examples' : '#workspace'
    if (window.location.hash !== hash) {
      history.replaceState(null, '', hash)
    }
  }

  const groups: NavGroup[] = []
  if (import.meta.env.STEMPROOF_SITE) {
    groups.push({
      title: 'Verify',
      items: [
        {
          id: 'verify',
          label: 'Verify WAV',
          icon: <IconShieldCheck />,
          active: false,
          href: resolvedVerify,
        },
      ],
    })
  }
  groups.push({
    title: 'Studio',
    items: [
      {
        id: 'workspace',
        label: 'Workspace',
        icon: <IconFolder />,
        active: mode === 'Workspace',
        onClick: () => selectMode('Workspace'),
      },
      {
        id: 'contributor',
        label: 'Contributor',
        icon: <IconKey />,
        active: mode === 'Contributor desk',
        onClick: () => selectMode('Contributor desk'),
      },
      {
        id: 'examples',
        label: 'Examples',
        icon: <IconLayers />,
        active: mode === 'Testnet examples',
        onClick: () => selectMode('Testnet examples'),
      },
    ],
  })

  const sidebarFooter = (
    <div className="fc-side-status">
      <div className="flex items-center justify-between gap-2">
        <span className="mode-pill">
          {mode === 'team' ? 'Workspace' : mode === 'Workspace' ? 'Live testnet' : 'Local files'}
        </span>
      </div>
      {trust ? (
        <>
          <div className="text-xs text-[var(--alpha-72)] truncate">
            {homeTarget ? 'Review files loaded' : trust.policy.epoch}
          </div>
          <button
            type="button"
            className="fc-btn fc-btn-dark fc-btn-sm w-full"
            onClick={() => {
              setTrust(undefined)
              selectMode('Workspace')
            }}
          >
            Change trust files
          </button>
        </>
      ) : (
        <span className="sp-field-hint">
          {mode === 'Workspace'
            ? 'No policy loaded'
            : mode === 'team'
              ? 'Invitation access'
              : 'On this device'}
        </span>
      )}
    </div>
  )

  return (
    <AppShell
      className="studio-app"
      homeHref={resolvedHome}
      groups={
        homeTarget
          ? navigation(
              mode === 'Workspace'
                ? entry
                  ? 'projects'
                  : 'workspace'
                : mode === 'Contributor desk'
                  ? 'contributor'
                  : mode === 'Testnet examples'
                    ? 'examples'
                    : mode === 'new'
                      ? 'projects'
                      : mode,
                collaboration,
            )
          : groups
      }
      sidebarFooter={sidebarFooter}
      sidebarFooterCollapsed={
        <div
          className="fc-rail-badge"
          title={
            trust
              ? trust.policy.epoch
              : mode === 'Workspace'
                ? 'Live testnet · No policy loaded'
                : 'Local files'
          }
        >
          <span className="fc-rail-dot" />
        </div>
      }
      headerLeft={
        <div className="flex items-center gap-2">
          {!homeTarget ? (
            <h1 className="studio-title">Licensing studio</h1>
          ) : (
            <span className="studio-title">
              {mode === 'Workspace' && entry
                ? 'Project'
                : mode === 'app'
                  ? 'Home'
                  : mode === 'new'
                    ? 'New project'
                    : mode === 'templates'
                      ? 'Library'
                      : mode === 'Contributor desk'
                        ? 'Requests'
                        : mode.charAt(0).toUpperCase() + mode.slice(1)}
            </span>
          )}
          <span className="header-mode-tag">
            {mode === 'team'
              ? 'Shared'
              : mode === 'Workspace' && trust && !homeTarget
                ? trust.policy.epoch
                : mode === 'Workspace'
                  ? 'Testnet'
                  : 'Local'}
          </span>
        </div>
      }
    >
      <Sharing key={mode} collaboration={collaboration}>
        <main className="fc-frame">
          {mode === 'app' || mode === 'projects' || mode === 'templates' || mode === 'new' ? (
            <Library
              key={mode}
              mode={mode}
              resume={(value) => {
                resume(value)
                if (
                  trust &&
                  !value.key.startsWith('local/') &&
                  !value.key.startsWith(
                    [trust.policy.epoch, trust.policy.checkout, trust.policy.policyId, ''].join('/'),
                  )
                )
                  setTrust(undefined)
                location.hash = 'workspace'
              }}
            />
          ) : mode === 'reviewer' ? (
            <Reviewer />
          ) : mode === 'invited' ? (
            <Contributor invited Connect={PayoutConnection} />
          ) : mode === 'editor' ? (
            <RecutPanel active />
          ) : mode === 'settings' ? (
            <Settings />
          ) : mode === 'team' ? (
            <Suspense fallback={<p role="status">Opening team…</p>}>
              <Team
                onReview={(file) => {
                  if (modeFromHash() !== 'team') return
                  receive(file)
                  location.hash = 'contributor'
                }}
              />
            </Suspense>
          ) : mode === 'Testnet examples' ? (
            <Examples start={() => {
              resume(undefined)
              setTrust(undefined)
              selectMode('Workspace')
              setPilot(true)
              window.scrollTo(0, 0)
            }} />
          ) : mode === 'Contributor desk' ? (
            <Contributor invitation={invitation} Connect={PayoutConnection} />
          ) : trust ? (
            <Workspace trust={trust} entry={entry} />
          ) : pilot ? (
            <PilotSetup onOpen={setTrust} />
          ) : (
            <>
              {entry && !entry.status && (
                <div className="fc-band">
                  <Progress step={2} />
                  <h2>{entry.data.title}</h2>
                  <p className="section-lead">
                    {entry.data.setupOnly
                      ? 'Your mix is saved. Confirm the contributor list before choosing the editor and sending requests.'
                      : 'Reopen the original team setup to check saved responses and continue collecting approvals.'}
                  </p>
                </div>
              )}
              <TrustSetup
                guided={!!entry}
                onOpen={(t) => {
                  if (
                    entry &&
                    !entry.key.startsWith('local/') &&
                    !entry.key.startsWith(
                      [t.policy.epoch, t.policy.checkout, t.policy.policyId, ''].join('/'),
                    )
                  )
                    throw Error('This project needs its original workspace policy.')
                  setTrust(t)
                }}
              />
            </>
          )}
        </main>
      </Sharing>
    </AppShell>
  )
}
